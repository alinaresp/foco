// La bitácora (PRD §15, TRD §7): quién hizo qué, cuándo y desde qué cliente, leído de `events` con los
// permisos de hoy. De la tarea se da el título de entonces, que es lo que queda tras purgarla.
// - Los `pomodoro.*` y los avisos no salen nunca: son de su cuenta.
// - Cada ejecución de una regla, tampoco: salen los cambios que hizo, y ella, en su propia lista.
// - Los de un adjunto sin publicar, solo a quien lo subió (D104).
// - Los de invitaciones, grants, roles y reglas, solo a quien gestiona personas (DP-06), y nunca un email.
// - Los de una tarea purgada, solo en la del workspace, que un guest no tiene.
import { and, desc, eq, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Actor, roleAllows } from "../auth/can";
import type { MemberRole } from "../auth/roles";
import type { Tx } from "../db/client";
import { inUuids } from "../db/in-uuids";
import { member, organization, user } from "../db/schema/auth";
import { events } from "../db/schema/events";
import { grants } from "../db/schema/grants";
import { boards, columns, projects, tasks } from "../db/schema/work";
import { Forbidden, Invalid, NotFound } from "../errors";
import type { ActorClient } from "../events/catalog";
import { parseStored, storedColumns, type StoredEvent } from "../events/outbox";
import { MANAGERS_ONLY } from "../realtime/outcomes";
import { uuidOrNull } from "../schemas/id";
import { accountCalendar } from "../work/calendar";
import { guestGrantReaches } from "../work/tasks";
import { signedBy } from "./signed-by";
import { ACTIVITY_PER_PAGE, type ActivityField, type ActivityKind } from "./values";

export interface ActivityEntry {
  eventId: string;
  createdAt: string;
  kind: ActivityKind;
  /** `null` si la cuenta ya no existe o si lo hizo el sistema o una regla: lo dice `client`. */
  actorName: string | null;
  client: ActorClient;
  /** El nombre del token con el que se hizo. */
  clientLabel: string | null;
  /** Con su título de entonces. */
  task: { key: string; title: string; purged: boolean } | null;
  /** El proyecto de hoy, en la del workspace y si no es de una tarea. */
  projectName: string | null;
  /** De qué o de quién: una columna, un tag, una persona. Contenido de personas. */
  details: string[];
  /** Lo que cambió, en `task.updated`. */
  fields: ActivityField[];
}

export interface Activity {
  entries: ActivityEntry[];
  /** Para pedir los anteriores; `null` si no hay más. */
  before: string | null;
  /** La de quien mira, para las fechas. */
  timeZone: string;
}

export type ActivityScope =
  | { kind: "workspace"; workspaceId: string }
  | { kind: "project"; workspaceId: string; projectId: string }
  | { kind: "task"; workspaceId: string; taskId: string };

/** Se fue: nadie más puede quitarse a sí mismo. */
const left = (event: StoredEvent) =>
  event.type === "member.removed" && event.payload.userId === event.actorId;

/** El tipo que se cuenta: algunos eventos dicen dos cosas distintas. */
export function kindOf(event: StoredEvent): ActivityKind {
  switch (event.type) {
    case "task.assignees_changed":
      if (event.payload.removed.length === 0) return "task.assigned";
      return event.payload.added.length === 0 ? "task.unassigned" : "task.assignees_changed";
    case "task.watching_changed":
      return event.payload.watching ? "task.watched" : "task.unwatched";
    case "checklist.item_updated":
      if (event.payload.done === undefined) return "checklist.item_updated";
      return event.payload.done ? "checklist.item_checked" : "checklist.item_unchecked";
    case "member.removed":
      return left(event) ? "member.left" : "member.removed";
    default:
      // Los demás que no son de aquí ya los quita la consulta.
      return event.type as ActivityKind;
  }
}

function fieldsOf(event: StoredEvent): ActivityField[] {
  if (event.type !== "task.updated") return [];
  const { changes } = event.payload;
  const fields: ActivityField[] = [];
  if (changes.title !== undefined) fields.push("title");
  if (changes.descriptionChanged !== undefined) fields.push("description");
  if (changes.priority !== undefined) fields.push("priority");
  if (changes.startDate !== undefined || changes.startTime !== undefined) fields.push("start");
  if (changes.dueDate !== undefined || changes.dueTime !== undefined) fields.push("due");
  if (changes.estimateMinutes !== undefined) fields.push("estimate");
  return fields;
}

/** Las personas de las que habla, por su id. */
function peopleIn(event: StoredEvent): string[] {
  switch (event.type) {
    case "task.assignees_changed":
      return event.payload.added.length === 0 ? event.payload.removed : event.payload.added;
    case "member.removed":
      return left(event) ? [] : [event.payload.userId];
    case "member.role_changed":
    case "grant.created":
    case "grant.revoked":
      return [event.payload.userId];
    case "workspace.ownership_transferred":
      return [event.payload.toUserId];
    default:
      return [];
  }
}

/** La columna de la que habla, si el evento no trae su nombre. */
function columnIn(event: StoredEvent): string | null {
  switch (event.type) {
    case "task.moved":
      return event.payload.toColumnId;
    case "column.moved":
    case "column.category_changed":
      return event.payload.columnId;
    default:
      return null;
  }
}

/** El nombre que trae el propio evento. El de una tarea va aparte, en `task`. */
function nameIn(event: StoredEvent): string | null {
  const { payload } = event as { payload: { name?: unknown } };
  return typeof payload.name === "string" ? payload.name : null;
}

const eventBoard = alias(boards, "event_board");

/** Un proyecto o una tarea ya resueltos, o un workspace: quien llama ya ha autorizado la lectura. */
export async function activityOf(
  tx: Tx,
  actor: Actor,
  scope: ActivityScope,
  asked: string | null,
): Promise<Activity> {
  if (actor.via === "system") throw new Forbidden(scope.kind, "task.read");
  const { userId } = actor;
  const before = asked === null ? null : uuidOrNull(asked);
  if (asked !== null && before === null) throw new Invalid("cursor_invalid", ["before"]);
  const [membership] = await tx
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, scope.workspaceId), eq(member.userId, userId)));
  if (membership === undefined) throw new NotFound(scope.kind);
  const role = membership.role as MemberRole;
  const guest = role === "guest";
  // Gestionar personas no se puede con un token (TRD §6): tampoco leer lo que solo ve quien las gestiona.
  const manages = actor.via === "session" && roleAllows(role, "members.manage");
  const within =
    scope.kind === "workspace"
      ? undefined
      : scope.kind === "project"
        ? eq(events.projectId, scope.projectId)
        : eq(events.taskId, scope.taskId);

  const found = await tx
    .select({
      ...storedColumns,
      actorName: user.name,
      liveTask: tasks.id,
      columnId: tasks.columnId,
      taskProjectId: boards.projectId,
      key: sql<string>`coalesce(
        ${organization.key} || '-' || ${tasks.number},
        (SELECT made.payload->>'key' FROM ${events} made
          WHERE made.task_id = ${events.taskId} AND made.type = 'task.created' LIMIT 1),
        '')`,
      projectName: projects.name,
      boardName: eventBoard.name,
    })
    .from(events)
    .innerJoin(organization, eq(organization.id, events.workspaceId))
    .leftJoin(user, signedBy)
    .leftJoin(tasks, eq(tasks.id, events.taskId))
    .leftJoin(boards, eq(boards.id, tasks.boardId))
    .leftJoin(projects, eq(projects.id, events.projectId))
    .leftJoin(eventBoard, eq(eventBoard.id, events.boardId))
    .where(
      and(
        eq(events.workspaceId, scope.workspaceId),
        within,
        before === null
          ? undefined
          : lt(
              events.seq,
              sql`(SELECT seq FROM ${events} last
                WHERE last.id = ${before} AND last.workspace_id = ${scope.workspaceId})`,
            ),
        sql`${events.type} NOT LIKE 'pomodoro.%' AND ${events.type} NOT LIKE 'notification.%'
          AND ${events.type} NOT IN ('automation.ran', 'automation.notified', 'automation.due', 'task.due_soon')`,
        or(sql`${events.type} NOT LIKE 'attachment.%'`, eq(events.actorId, userId)),
        manages ? undefined : notInArray(events.type, [...MANAGERS_ONLY]),
        scope.kind === "workspace" ? undefined : or(isNull(events.taskId), isNotNull(tasks.id)),
        guest ? or(isNull(events.taskId), guestGrantReaches(userId)) : undefined,
      ),
    )
    .orderBy(desc(events.seq))
    .limit(ACTIVITY_PER_PAGE + 1);

  const page = found
    .slice(0, ACTIVITY_PER_PAGE)
    .flatMap(
      ({ actorName, liveTask, columnId, taskProjectId, key, projectName, boardName, ...row }) => {
        const event = parseStored(row);
        // De un catálogo anterior: no se sabe contar.
        if (typeof event === "string") return [];
        return [
          { event, actorName, liveTask, columnId, taskProjectId, key, projectName, boardName },
        ];
      },
    );

  const peopleIds = new Set(page.flatMap(({ event }) => peopleIn(event)));
  const people =
    peopleIds.size === 0
      ? []
      : await tx
          .select({ id: user.id, name: user.name })
          .from(user)
          .where(inUuids(user.id, peopleIds));
  const personName = new Map(people.map(({ id, name }) => [id, name]));
  const columnIds = new Set(page.flatMap(({ event }) => columnIn(event) ?? []));
  const named =
    columnIds.size === 0
      ? []
      : await tx
          .select({ id: columns.id, name: columns.name, projectId: boards.projectId })
          .from(columns)
          .innerJoin(boards, eq(boards.id, columns.boardId))
          .where(and(eq(boards.workspaceId, scope.workspaceId), inUuids(columns.id, columnIds)));
  const columnById = new Map(named.map((column) => [column.id, column]));
  // Quien solo tiene la tarea no abre su tablero: de sus columnas, ve en la que está.
  const opens = guest
    ? new Set(
        (
          await tx
            .select({ id: grants.resourceId })
            .from(grants)
            .where(
              and(
                eq(grants.userId, userId),
                eq(grants.workspaceId, scope.workspaceId),
                eq(grants.resourceType, "project"),
              ),
            )
        ).map(({ id }) => id),
      )
    : null;

  const entries = page.map((row): ActivityEntry => {
    const { event } = row;
    const column = columnById.get(columnIn(event) ?? "");
    const columnName =
      column !== undefined &&
      (opens === null || opens.has(column.projectId) || column.id === row.columnId)
        ? column.name
        : null;
    const aboutTask = event.taskId !== null;
    // Un campo de un proyecto por el que pasó la tarea: su nombre, solo a quien lo abre (DP-24).
    const hidden =
      event.type === "task.field_changed" &&
      event.projectId !== row.taskProjectId &&
      opens?.has(event.projectId ?? "") === false;
    const name =
      (hidden ? null : nameIn(event)) ??
      columnName ??
      (event.type.startsWith("board.") ? row.boardName : null);
    return {
      eventId: event.id,
      createdAt: event.createdAt,
      kind: kindOf(event),
      actorName: row.actorName,
      client: event.actorClient as ActorClient,
      clientLabel: event.clientLabel,
      task:
        aboutTask && scope.kind !== "task"
          ? {
              key: row.key,
              title: (event.payload as { title: string }).title,
              purged: row.liveTask === null,
            }
          : null,
      projectName: scope.kind === "workspace" && !aboutTask ? row.projectName : null,
      details: [
        ...(name === null ? [] : [name]),
        ...peopleIn(event).flatMap((id) => personName.get(id) ?? []),
      ],
      fields: fieldsOf(event),
    };
  });
  const { timeZone } = await accountCalendar(tx, userId);
  return {
    entries,
    before: found.length > ACTIVITY_PER_PAGE ? found[ACTIVITY_PER_PAGE - 1]!.id : null,
    timeZone,
  };
}
