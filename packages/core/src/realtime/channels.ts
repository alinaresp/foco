// Por qué canales pasa cada evento (TRD §8) y qué eventos pueden quitarle el acceso a alguien.
import type { EventType } from "../events/catalog";
import type { StoredEvent } from "../events/outbox";
import {
  boardChannel,
  type ChannelName,
  projectChannel,
  taskChannel,
  userChannel,
  wsChannel,
} from "./protocol";

/** Los de foco: siempre llevan la cuenta en `actorId`, aunque los emita el sistema (TRD §5). */
export const isFocusEvent = (event: Pick<StoredEvent, "type">): boolean =>
  event.type.startsWith("pomodoro.");

/** Un foco terminado cambia el tiempo dedicado de su tarea, y es lo único de él que ven los demás. */
export const changesTaskTime = (event: Pick<StoredEvent, "type" | "taskId">): boolean =>
  event.type === "pomodoro.completed" && event.taskId !== null;

/** Los de un adjunto aún sin publicar: solo existe para quien lo subió, que ya tiene la respuesta de su
 * petición. No salen por ningún canal (TRD D104). */
export const isDraftEvent = (event: Pick<StoredEvent, "type">): boolean =>
  event.type.startsWith("attachment.");

/** Los de los avisos: solo son de su cuenta, que está en su payload (TRD D107). */
export const isNotificationEvent = (
  event: StoredEvent,
): event is Extract<StoredEvent, { type: `notification.${string}` }> =>
  event.type.startsWith("notification.");

/** Los que cambian a qué llega una cuenta, que está en su payload: ella los oye por su `user:`, aunque
 * no pueda oír el workspace. Los mismos que el índice `events_access_user_created_idx`. */
export const ACCESS_EVENTS = [
  "grant.created",
  "grant.revoked",
  "member.removed",
  "member.role_changed",
] as const satisfies readonly EventType[];
const ACCESS = new Set<string>(ACCESS_EVENTS);
export const accessAccount = (event: StoredEvent): string | null =>
  ACCESS.has(event.type) ? (event.payload as { userId: string }).userId : null;

/** Los de tags solo pasan por el canal del workspace, que un guest no puede oír. */
export const changesTags = (event: Pick<StoredEvent, "type">): boolean =>
  event.type.startsWith("tag.");

/** Las columnas de un tablero se ven también desde sus tareas. */
export const changesColumns = (event: Pick<StoredEvent, "type">): boolean =>
  event.type.startsWith("column.");

/** Canales que contienen el evento: los de su workspace, proyecto, tablero y tarea; en una
 * transferencia, también los de origen; si cambia el acceso de alguien, el `user:` de esa cuenta; para `workspace.deleted`, el `user:` de cada cuenta que era
 * miembro (el evento ya no tiene workspace); para un aviso, solo el `user:` de su cuenta; y, para los
 * de foco, solo el `user:` de su cuenta: nadie
 * más ve quién está en foco ni en qué (PRD DP-20). */
export function eventChannels(event: StoredEvent): ChannelName[] {
  if (event.type === "workspace.deleted") return event.payload.memberIds.map(userChannel);
  if (isFocusEvent(event)) return event.actorId === null ? [] : [userChannel(event.actorId)];
  if (isDraftEvent(event)) return [];
  if (isNotificationEvent(event)) return [userChannel(event.payload.userId)];
  const channels: ChannelName[] = [];
  if (event.workspaceId !== null) channels.push(wsChannel(event.workspaceId));
  if (event.projectId !== null) channels.push(projectChannel(event.projectId));
  if (event.boardId !== null) channels.push(boardChannel(event.boardId));
  if (event.taskId !== null) channels.push(taskChannel(event.taskId));
  const account = accessAccount(event);
  if (account !== null) channels.push(userChannel(account));
  if (event.type === "task.transferred") {
    channels.push(projectChannel(event.payload.fromProjectId));
    channels.push(boardChannel(event.payload.fromBoardId));
  }
  return [...new Set(channels)];
}

/** Cuentas cuyas suscripciones hay que recomprobar antes de entregar este evento o cualquier otro
 * posterior (TRD §8, «Pérdida de acceso»). */
export function accessLossAccounts(event: StoredEvent): readonly string[] | "everyone" {
  switch (event.type) {
    case "member.removed":
    case "member.role_changed":
    case "grant.revoked":
      return [event.payload.userId];
    case "workspace.deleted":
      return event.payload.memberIds;
    // Nadie la puede leer ya, ni sus subtareas.
    case "task.purged":
      return "everyone";
    // Quien leía la tarea, o una de sus subtareas, por un grant del proyecto de origen: el evento no
    // dice quiénes son.
    case "task.transferred":
      return event.payload.fromProjectId === event.projectId ? [] : "everyone";
    default:
      return [];
  }
}

/** Eventos de una tarea que cambian también sus subtareas, que el evento no nombra. */
export const SUBTASK_EVENTS: ReadonlySet<string> = new Set<EventType>([
  "task.transferred",
  "task.trashed",
  "task.purged",
  "task.restored",
]);
export const changesSubtasks = (event: StoredEvent): boolean => SUBTASK_EVENTS.has(event.type);

/** Lo que cambia la papelera o se lleva un aviso. Un guest que solo tiene una tarea no oye el proyecto ni
 * el tablero: a él le llega por su `user:`, si esa tarea es la suya. */
export const SHARED_TASK_EVENTS = [
  "task.trashed",
  "task.restored",
  "task.purged",
  "comment.deleted",
] as const satisfies readonly EventType[];
export const changesSharedTask = (event: Pick<StoredEvent, "type">): boolean =>
  (SHARED_TASK_EVENTS as readonly string[]).includes(event.type);

/** Eventos de un proyecto que cambian lo que se ve o se puede hacer en sus tareas, que el evento no nombra. */
export const PROJECT_TASK_EVENTS: ReadonlySet<string> = new Set<EventType>([
  "project.archived",
  "project.unarchived",
  "field.created",
  "field.updated",
  "field.deleted",
]);
export const changesProjectTasks = (event: StoredEvent): boolean =>
  PROJECT_TASK_EVENTS.has(event.type);
