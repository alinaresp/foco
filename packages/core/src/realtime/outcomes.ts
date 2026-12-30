// Qué recibe cada suscrito de unos eventos que pasan por un canal (TRD §8), con el estado de hoy: en
// vivo, uno (`filterRecipients`); al reconectar, los pendientes de una cuenta (`replayEvents`). Un
// número fijo de consultas, sean cuantos sean los eventos y las cuentas.
// - Quien ya no puede leer el canal lo pierde (`lost`). Quien sí, pero no la tarea del evento, no
//   recibe nada; si es la transferencia que la sacó de su tablero o proyecto, `task.left`.
// - Una tarea eliminada para siempre ya no la lee nadie: por el canal de su proyecto sale solo que algo
//   cambió (`task.list_changed`), para quien no puede oír el workspace.
// - Por el canal de una subtarea, lo que cambió con su padre va como `task.parent_changed`; por el de
//   la tarea padre, lo que cambia en una subtarea, como `task.subtask_changed`.
// - Por el canal de una tarea, que su proyecto se archivó o se desarchivó, o que cambiaron sus campos, va como
//   `task.project_changed`, sin decir cuál: quien solo tiene la tarea puede no verlo.
// - Por el canal de una tarea, un cambio en las columnas de su tablero va como `task.column_changed`:
//   quien solo tiene la tarea no oye el tablero.
// - De los de foco, por el canal de su tarea solo sale que cambió su tiempo dedicado
//   (`task.time_changed`), sin de quién es la sesión (PRD DP-20).
// - Los eventos que llevan invitaciones, grants o roles de otros solo llegan a quien gestiona personas
//   (DP-06), y a la cuenta cuyo rol cambió, `member.own_role_changed`; las altas y bajas llegan a
//   todos, pero sin el rol a quien no gestiona personas (PRD §6.3.5).
// - Un guest no recibe los ids de los contenedores que no puede leer, como en `tasks.get` (D56), ni qué
//   campo personalizado cambió en un proyecto que no puede leer, ni con qué tarea es una dependencia.
// - `user:<id>`: `workspace.deleted` llega a cada exmiembro proyectado, sin la lista de miembros; y los
//   de foco de la cuenta, sin su tarea si hoy no puede leerla (adv.pomodoro.stats-hide-lost-access).
//   Que cambió a qué llega la cuenta va como `grant.own_changed`, y a un guest, que cambiaron los tags,
//   como `tag.list_changed`; y a quien solo tiene una tarea, que cambió su papelera,
//   como `task.list_changed`, o que se borró un comentario, como `comment.list_changed`: sin nada más,
//   porque el workspace no puede oírlo.
// - Un aviso, solo a su cuenta y solo que lo hay: qué dice se lee con sus permisos de hoy.
import { roleAllows } from "../auth/can";
import { loadReadAccess } from "../auth/read-access";
import type { Tx } from "../db/client";
import type { StoredEvent } from "../events/outbox";
import {
  accessAccount,
  changesColumns,
  changesProjectTasks,
  changesSubtasks,
  changesTags,
  changesTaskTime,
  changesSharedTask,
  eventChannels,
  isFocusEvent,
  isNotificationEvent,
} from "./channels";
import {
  boardChannel,
  parseChannel,
  projectChannel,
  type RealtimeEvent,
  taskChannel,
} from "./protocol";
import { readableBy } from "./readable";
import { resolveChannels } from "./resolve";
import { withoutFocusTask } from "./scopes";
import { heardSharedTask, purgedParent } from "./shared-task";
import { wireEvent } from "./wire";

export type Outcome =
  | { kind: "event"; event: RealtimeEvent }
  | { kind: "skip" }
  /** Ya no puede leer el canal: el worker lo da de baja con `unsubscribed`. */
  | { kind: "lost" };

/** Eventos con datos que solo ve quien gestiona personas (DP-06) o automatizaciones, en vivo y en la bitácora. */
export const MANAGERS_ONLY: ReadonlySet<string> = new Set<string>([
  "invitation.created",
  "invitation.canceled",
  "invitation.resent",
  "invitation.accepted",
  "grant.created",
  "grant.revoked",
  "member.role_changed",
  "workspace.ownership_transferred",
  "automation.created",
  "automation.updated",
  "automation.deleted",
  "automation.paused",
  "automation.ran",
  "automation.notified",
  "automation.due",
  // A quién se avisa: a cada uno le llega su aviso.
  "task.due_soon",
]);

/** Eventos que un member sí recibe, sin el rol de la otra persona. */
const WITHOUT_ROLE = new Set<string>(["member.joined", "member.removed"]);

/** Canales cuyo recurso hace falta para decidir sobre un evento. */
function involved(event: StoredEvent) {
  const transfer = event.type === "task.transferred" ? event.payload : null;
  return {
    transfer,
    task: event.taskId === null ? null : taskChannel(event.taskId),
    project: event.projectId === null ? null : projectChannel(event.projectId),
    origin: transfer === null ? null : projectChannel(transfer.fromProjectId),
    parent:
      event.type === "task.created" && event.payload.parentId !== null
        ? taskChannel(event.payload.parentId)
        : null,
  };
}

/** Un evento de foco por el canal de su cuenta. Sin acceso a la tarea queda solo el temporizador. Su
 * proyecto y su tablero no van nunca: aquí no hacen falta y un guest puede no verlos (D56). */
function focusEvent(event: StoredEvent, readable: ReadonlySet<string>): RealtimeEvent {
  const wire = { ...wireEvent(event), projectId: null, boardId: null };
  return event.taskId === null || readable.has(event.taskId) ? wire : withoutFocusTask(wire);
}

/** `user:<id>`: solo su dueño, y solo lo que le toca. */
function forAccount(
  event: StoredEvent,
  accountId: string,
  userIds: readonly string[],
  readable: ReadonlySet<string>,
  /** La cuenta es guest del workspace del evento. */
  guest: boolean,
  /** Los de la papelera o de comentarios borrados que alcanzan a una tarea que tiene compartida. */
  heard: ReadonlySet<string>,
) {
  const { id, seq, createdAt } = event;
  const outcomes = new Map<string, Outcome>();
  for (const userId of userIds) {
    const own = userId === accountId;
    if (own && event.type === "workspace.deleted" && event.payload.memberIds.includes(userId)) {
      outcomes.set(userId, {
        kind: "event",
        event: {
          id: event.id,
          seq: event.seq,
          createdAt: event.createdAt,
          type: event.type,
          workspaceId: event.payload.workspaceId,
          key: event.payload.key,
        },
      });
    } else if (own && isFocusEvent(event) && event.actorId === userId) {
      outcomes.set(userId, { kind: "event", event: focusEvent(event, readable) });
    } else if (own && isNotificationEvent(event) && event.payload.userId === userId) {
      outcomes.set(userId, { kind: "event", event: { id, seq, createdAt, type: event.type } });
    } else if (own && accessAccount(event) === userId) {
      outcomes.set(userId, {
        kind: "event",
        event: { id, seq, createdAt, type: "grant.own_changed" },
      });
    } else if (own && guest && heard.has(event.id)) {
      outcomes.set(userId, {
        kind: "event",
        event: {
          id,
          seq,
          createdAt,
          type: event.type === "comment.deleted" ? "comment.list_changed" : "task.list_changed",
        },
      });
    } else if (own && guest && changesTags(event)) {
      outcomes.set(userId, {
        kind: "event",
        event: { id, seq, createdAt, type: "tag.list_changed" },
      });
    } else {
      outcomes.set(userId, own ? { kind: "skip" } : { kind: "lost" });
    }
  }
  return outcomes;
}

/** Un mapa de cuenta a resultado por cada evento, en su orden. */
export async function decideOutcomes(
  tx: Tx,
  input: { events: readonly StoredEvent[]; channel: string; userIds: readonly string[] },
): Promise<Map<string, Outcome>[]> {
  const channel = parseChannel(input.channel);
  if (channel === null || input.userIds.length === 0) return input.events.map(() => new Map());
  if (channel.kind === "user") {
    const taskIds = input.events.flatMap((event) =>
      isFocusEvent(event) && event.taskId !== null ? [event.taskId] : [],
    );
    const readable = await readableBy(tx, channel.id, taskIds);
    const tagged = input.events.flatMap((event) =>
      (changesTags(event) || changesSharedTask(event)) && event.workspaceId !== null
        ? [event.workspaceId]
        : [],
    );
    const access = await loadReadAccess(tx, [channel.id], tagged);
    const heard = await heardSharedTask(tx, channel.id, input.events);
    return input.events.map((event) => {
      const guest =
        event.workspaceId !== null && access.role(channel.id, event.workspaceId) === "guest";
      return forAccount(event, channel.id, input.userIds, readable, guest, heard);
    });
  }

  const names = input.events.flatMap((event) => {
    const { task, project, origin, parent } = involved(event);
    return [task, project, origin, parent].filter((name) => name !== null);
  });
  const resources = await resolveChannels(tx, [input.channel, ...new Set(names)]);
  const access = await loadReadAccess(
    tx,
    input.userIds,
    [...resources.values()].map((resource) => resource.workspaceId),
  );
  const reads = (userId: string, name: string | null) => {
    const resource = name === null ? undefined : resources.get(name);
    return resource !== undefined && access.reads(userId, resource);
  };
  const own = resources.get(input.channel);
  /** Qué le pasa a la tarea del canal con un evento que no pasa por él: de su proyecto, de otra tarea o
   * de foco. */
  const relation = (
    task: { taskId: string; parentTaskId: string | null; projectId: string; boardId?: string },
    event: StoredEvent,
  ) => {
    if (changesProjectTasks(event)) {
      return event.projectId === task.projectId ? "task.project_changed" : null;
    }
    if (changesColumns(event)) {
      return event.boardId === task.boardId ? "task.column_changed" : null;
    }
    if (event.taskId === null) return null;
    if (isFocusEvent(event)) {
      return changesTaskTime(event) && event.taskId === task.taskId ? "task.time_changed" : null;
    }
    if (changesSubtasks(event) && task.parentTaskId === event.taskId) return "task.parent_changed";
    // Eliminada para siempre, ya no hay fila en la que mirar su padre: va en el evento.
    if (purgedParent(event) === task.taskId) return "task.subtask_changed";
    const other = resources.get(taskChannel(event.taskId));
    return other?.kind === "task" && other.parentTaskId === task.taskId
      ? "task.subtask_changed"
      : null;
  };

  return input.events.map((event) => {
    const outcomes = new Map<string, Outcome>();
    const { id, seq, createdAt } = event;
    // Un evento solo pasa por los canales que lo contienen; además, avisa a la tarea padre y, si
    // cambia una tarea con sus subtareas, a ellas; uno de foco, a la suya; y el archivado de un
    // proyecto o las columnas de un tablero, a las suyas.
    if (!eventChannels(event).some((name) => name === input.channel)) {
      const related = own?.kind === "task" ? relation(own, event) : null;
      if (own?.kind === "task" && related !== null) {
        // Sin nada de la otra tarea (quien lee la subtarea puede no poder leer el padre) ni de quién.
        const notice = { id, seq, createdAt, type: related, taskId: own.taskId };
        for (const userId of input.userIds) {
          outcomes.set(
            userId,
            access.reads(userId, own) ? { kind: "event", event: notice } : { kind: "lost" },
          );
        }
        return outcomes;
      }
      for (const userId of input.userIds) outcomes.set(userId, { kind: "skip" });
      return outcomes;
    }
    const { transfer, task, project, origin, parent } = involved(event);
    // El canal pierde la tarea con esta transferencia: su tablero de origen o, si cambia de proyecto,
    // el proyecto de origen.
    const leaves =
      transfer !== null &&
      (input.channel === boardChannel(transfer.fromBoardId) ||
        (input.channel === origin && origin !== project));

    const full = wireEvent(event);
    const withoutRole = WITHOUT_ROLE.has(event.type)
      ? { ...full, payload: { userId: (event.payload as { userId: string }).userId } }
      : full;
    /** Lo que recibe un guest: sin los contenedores que no puede leer. */
    const forGuest = (userId: string): RealtimeEvent => {
      const payload: Record<string, unknown> = { ...event.payload };
      if (transfer !== null && !reads(userId, origin)) {
        delete payload["fromProjectId"];
        delete payload["fromBoardId"];
      }
      if (parent !== null && !reads(userId, parent)) payload["parentId"] = null;
      // Al reconectar puede ser de un proyecto por el que la tarea pasó, que no conoce (PRD DP-24).
      if (event.type === "task.field_changed" && !reads(userId, project)) {
        delete payload["fieldId"];
        delete payload["name"];
      }
      // La otra tarea puede no poder verla: qué dependencias hay se lee con `tasks.get`.
      if (event.type === "task.dependency_added" || event.type === "task.dependency_removed") {
        delete payload["otherTaskId"];
        delete payload["relation"];
      }
      const place = reads(userId, project) ? {} : { projectId: null, boardId: null };
      return { ...full, ...place, payload };
    };

    for (const userId of input.userIds) {
      const role = event.workspaceId === null ? undefined : access.role(userId, event.workspaceId);
      if (role === undefined || !reads(userId, input.channel)) {
        outcomes.set(userId, { kind: "lost" });
        continue;
      }
      const manager = roleAllows(role, "members.manage");
      if (channel.kind === "project" && event.type === "task.purged") {
        const event = { id, seq, createdAt, type: "task.list_changed" };
        outcomes.set(userId, { kind: "event", event });
      } else if (channel.kind !== "ws" && task !== null && !reads(userId, task)) {
        outcomes.set(
          userId,
          leaves
            ? {
                kind: "event",
                event: {
                  id: event.id,
                  seq: event.seq,
                  createdAt: event.createdAt,
                  type: "task.left",
                  taskId: event.taskId,
                  boardId: transfer.fromBoardId,
                },
              }
            : { kind: "skip" },
        );
      } else if (MANAGERS_ONLY.has(event.type) && !manager) {
        // Quien deja de gestionar personas tiene que saber que su rol cambió, y nada más.
        const own = event.type === "member.role_changed" && event.payload.userId === userId;
        outcomes.set(
          userId,
          own
            ? {
                kind: "event",
                event: { id, seq, createdAt, type: "member.own_role_changed" },
              }
            : { kind: "skip" },
        );
      } else if (role === "guest") {
        outcomes.set(userId, { kind: "event", event: forGuest(userId) });
      } else {
        outcomes.set(userId, { kind: "event", event: manager ? full : withoutRole });
      }
    }
    return outcomes;
  });
}
