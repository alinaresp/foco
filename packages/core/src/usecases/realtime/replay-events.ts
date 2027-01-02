// Puesta al día de un canal al reconectar (TRD §8, D23): los eventos confirmados desde el último que
// recibió el cliente (`since`), decididos hoy para esa cuenta. `seq` y `created_at` son de antes del
// commit, pero ninguna transacción de `core` dura más de 30 s: lo confirmado después de `since` es de,
// como mucho, 30 s antes. Se reenvía todo desde ahí y el cliente descarta los `id` que ya tiene.
// `resync` pide recargar los datos del canal: si `since` no es un evento suyo (nunca se leen eventos
// de otro), si es de hace más de un día o si hay más de `REPLAY_LIMIT` por enviar.
// En `user:<id>`, la cascada de un workspace borrado pudo llevarse el `since`: van los
// `workspace.deleted` de la cuenta desde `sinceAt`, y además `resync`.
import {
  and,
  asc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNull,
  max,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { TRANSACTION_TIMEOUT_S, type Tx } from "../../db/client";
import { member } from "../../db/schema/auth";
import { events } from "../../db/schema/events";
import { grants } from "../../db/schema/grants";
import { tasks } from "../../db/schema/work";
import type { EventType } from "../../events/catalog";
import { parseStored, storedColumns } from "../../events/outbox";
import {
  ACCESS_EVENTS,
  PROJECT_TASK_EVENTS,
  SUBTASK_EVENTS,
  SHARED_TASK_EVENTS,
} from "../../realtime/channels";
import { decideOutcomes } from "../../realtime/outcomes";
import {
  type Channel,
  parseChannel,
  type RealtimeEvent,
  REPLAY_LIMIT,
} from "../../realtime/protocol";
import { resolveChannels } from "../../realtime/resolve";
import { grantsHearingTask } from "../../realtime/shared-task";
import { eventWithin } from "../../realtime/scopes";
import type { Scope } from "../../tokens/values";
import { readUseCase } from "../define";

/** Tras más tiempo se recarga: así un `since` antiguo no hace leer todo el historial. */
const MAX_AGE_HOURS = 24;

const arrivals = alias(events, "arrivals");

export type Replay =
  | { kind: "replay"; events: RealtimeEvent[]; resync: boolean }
  /** Ya no puede leer el canal. */
  | { kind: "lost" };

/** Los eventos que pasan por el canal; los mismos que `eventChannels` y, por el de una tarea, los
 * de sus subtareas, los de su padre que la cambian, el archivado de su proyecto, las columnas de su tablero
 * y los focos terminados en ella. */
async function within(
  tx: Tx,
  name: string,
  channel: Channel,
  scopes: readonly Scope[] | null,
  only: string | null,
): Promise<SQL | undefined> {
  if (channel.kind === "user") {
    // Los de foco de la cuenta, con tarea o sin ella (índice `events_focus_actor_created_idx`).
    const focus = and(eq(events.actorId, channel.id), sql`${events.type} LIKE 'pomodoro.%'`);
    // Un token sin `read` no recibe los demás: tampoco cuentan para el tope ni valen de `since`.
    if (scopes !== null && !scopes.includes("read")) return focus;
    // Lo que cambió a qué llega (índice `events_access_user_created_idx`) y los tags de donde es guest.
    const access = and(
      sql`${events.type} IN (${sql.raw(ACCESS_EVENTS.map((type) => `'${type}'`).join(", "))})`,
      sql`${events.payload}->>'userId' = ${channel.id}`,
    );
    // Sus avisos (índice `events_notification_user_created_idx`).
    const notices = and(
      sql`${events.type} LIKE 'notification.%'`,
      sql`${events.payload}->>'userId' = ${channel.id}`,
    );
    const guestIn = tx
      .select({ id: member.organizationId })
      .from(member)
      .where(and(eq(member.userId, channel.id), eq(member.role, "guest")));
    const tags = and(inArray(events.workspaceId, guestIn), sql`${events.type} LIKE 'tag.%'`);
    // Lo que cambió la papelera, o un comentario borrado, en una tarea que tiene compartida.
    const held = tx
      .select({ one: sql`1` })
      .from(grants)
      .where(
        and(
          eq(grants.userId, channel.id),
          grantsHearingTask({
            type: sql`${events.type}`,
            taskId: sql`${events.taskId}`,
            workspaceId: sql`${events.workspaceId}`,
            parentId: sql`${events.payload}->>'parentId'`,
          }),
        ),
      );
    const shared = and(
      inArray(events.workspaceId, guestIn),
      inArray(events.type, [...SHARED_TASK_EVENTS]),
      exists(held),
    );
    const heard = or(
      access,
      notices,
      tags,
      shared,
      and(
        isNull(events.workspaceId),
        eq(events.type, "workspace.deleted" satisfies EventType),
        sql`${events.payload}->'memberIds' ? ${channel.id}`,
      ),
      focus,
    );
    if (only === null) return heard;
    // Un token limitado a un workspace: lo de ese y el temporizador de la cuenta.
    return and(heard, or(focus, eq(events.workspaceId, only)));
  }
  const resource = (await resolveChannels(tx, [name])).get(name);
  if (resource === undefined) return undefined;
  // Los de foco y los avisos solo pasan por `user:`, y los de un adjunto sin publicar, por ninguno: aquí ni salen ni
  // cuentan para el tope.
  const inWorkspace = and(
    eq(events.workspaceId, resource.workspaceId),
    sql`${events.type} NOT LIKE 'pomodoro.%'`,
    sql`${events.type} NOT LIKE 'attachment.%'`,
    sql`${events.type} NOT LIKE 'notification.%'`,
  );
  if (resource.kind === "workspace") return inWorkspace;
  if (resource.kind === "task") {
    const parent =
      resource.parentTaskId === null
        ? undefined
        : and(eq(events.taskId, resource.parentTaskId), inArray(events.type, [...SUBTASK_EVENTS]));
    const subtasks = tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.parentId, channel.id));
    // Lo que le pasó al proyecto antes de llegar ella (o su padre, que la lleva consigo) no era suyo.
    // Entre dos tableros del mismo proyecto no llega: ya estaba.
    const travelled = [channel.id, resource.parentTaskId].filter((id) => id !== null);
    const arrivedFrom = (elsewhere?: SQL) =>
      tx
        .select({ seq: max(arrivals.seq) })
        .from(arrivals)
        .where(
          and(
            inArray(arrivals.taskId, travelled),
            eq(arrivals.type, "task.transferred" satisfies EventType),
            elsewhere,
          ),
        );
    const arrival = arrivedFrom(
      sql`${arrivals.payload}->>'fromProjectId' <> ${resource.projectId}`,
    );
    // Las columnas de su tablero, desde que llegó a él.
    const columns = and(
      eq(events.boardId, resource.boardId!),
      sql`${events.type} LIKE 'column.%'`,
      gt(events.seq, sql`coalesce(${arrivedFrom()}, 0)`),
    );
    const project = and(
      eq(events.projectId, resource.projectId),
      inArray(events.type, [...PROJECT_TASK_EVENTS]),
      gt(events.seq, sql`coalesce(${arrival}, 0)`),
    );
    return or(
      and(
        inWorkspace,
        or(
          eq(events.taskId, channel.id),
          parent,
          project,
          columns,
          inArray(events.taskId, subtasks),
          // La subtarea que se eliminó para siempre ya no está entre ellas.
          and(
            eq(events.type, "task.purged" satisfies EventType),
            sql`${events.payload}->>'parentId' = ${channel.id}`,
          ),
        ),
      ),
      and(eq(events.taskId, channel.id), eq(events.type, "pomodoro.completed" satisfies EventType)),
    );
  }
  const [column, origin] =
    channel.kind === "board"
      ? [events.boardId, "fromBoardId"]
      : [events.projectId, "fromProjectId"];
  const left = and(
    eq(events.type, "task.transferred" satisfies EventType),
    sql`${events.payload}->>${origin} = ${channel.id}`,
  );
  return and(inWorkspace, or(eq(column, channel.id), left));
}

const isOld = (at: Temporal.Instant) =>
  Temporal.Instant.compare(at, Temporal.Now.instant().subtract({ hours: MAX_AGE_HOURS })) < 0;

export const replayEvents = readUseCase(
  "realtime.replayEvents",
  async (
    tx,
    input: {
      userId: string;
      /** Los del token del socket; `null` en una sesión. */
      scopes: readonly Scope[] | null;
      /** El único workspace que alcanza ese token; `null`, todos. */
      onlyWorkspaceId: string | null;
      channel: string;
      since: string;
      sinceAt?: string | undefined;
    },
  ): Promise<Replay> => {
    const resync: Replay = { kind: "replay", events: [], resync: true };
    const channel = parseChannel(input.channel);
    const only = input.onlyWorkspaceId;
    const inChannel =
      channel === null ? undefined : await within(tx, input.channel, channel, input.scopes, only);
    if (channel === null || inChannel === undefined) return { kind: "lost" };

    const [since] = await tx
      .select({ createdAt: storedColumns.createdAt, own: sql<boolean>`(${inChannel})` })
      .from(events)
      .where(eq(events.id, input.since));
    // Solo cuenta lo que dice el cliente en `user:` y si el evento ya no existe.
    // A un token limitado, el de otro workspace es como uno que no existe.
    const unseen = since === undefined || (only !== null && !since.own);
    const gone = unseen && channel.kind === "user";
    const from = gone ? input.sinceAt : since?.own === true ? since.createdAt : undefined;
    if (from === undefined || isOld(Temporal.Instant.from(from))) return resync;

    const rows = await tx
      .select(storedColumns)
      .from(events)
      .where(
        and(
          inChannel,
          ne(events.id, input.since),
          gte(
            events.createdAt,
            sql`${from}::timestamptz - make_interval(secs => ${TRANSACTION_TIMEOUT_S})`,
          ),
        ),
      )
      .orderBy(asc(events.seq))
      .limit(REPLAY_LIMIT + 1);
    if (rows.length > REPLAY_LIMIT) return resync;

    const stored = rows.map(parseStored);
    const valid = stored.filter((event) => typeof event !== "string");
    const outcomes = await decideOutcomes(tx, {
      events: valid,
      channel: input.channel,
      userIds: [input.userId],
    });
    const decided = outcomes.map((outcome) => outcome.get(input.userId));
    if (decided.some((outcome) => outcome?.kind === "lost")) return { kind: "lost" };
    return {
      kind: "replay",
      events: decided.flatMap((outcome, i) =>
        outcome?.kind === "event" ? (eventWithin(valid[i]!, outcome.event, only) ?? []) : [],
      ),
      // Uno que ya no valida con el catálogo tampoco salió en vivo: se recarga.
      resync: gone || valid.length < stored.length,
    };
  },
);
