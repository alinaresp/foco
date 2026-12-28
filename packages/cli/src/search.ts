// Buscar tareas y comentarios de un workspace, y leer las notificaciones de la cuenta (TRD §10): lo mismo
// en la terminal y en el MCP. Qué puede ver cada cual lo decide la API.
import type { NotificationKind } from "@foco/core/notification-forms";
import { plain, table } from "./output";
import { workspaceIdOf } from "./refs";
import type { Outputs, Session } from "./session";

type Notification = Outputs["notifications"]["list"]["notifications"][number];

/** Notificaciones que se enseñan de una vez, y las que se pueden pedir como mucho. */
export const NOTIFICATIONS = 30;
export const NOTIFICATIONS_MAX = 200;

export async function searchRows(session: Session, text: string) {
  const workspaceId = await workspaceIdOf(session);
  const found = await session.read((api) => api.search.find.query({ workspaceId, text }));
  return {
    tasks: found.tasks.map(({ key, title, columnName }) => ({ key, title, column: columnName })),
    comments: found.comments.map(({ commentId, key, title, authorName, automated, excerpt }) => ({
      commentId,
      key,
      title,
      author: authorName,
      automated,
      excerpt,
    })),
    truncated: found.more.tasks || found.more.comments,
  };
}

export function searchLines({
  tasks,
  comments,
}: Pick<Awaited<ReturnType<typeof searchRows>>, "tasks" | "comments">): string {
  const parts: string[] = [];
  if (tasks.length > 0) {
    parts.push(
      table(
        ["CLAVE", "TÍTULO", "COLUMNA"],
        tasks.map(({ key, title, column }) => [key, title, column]),
      ),
    );
  }
  if (comments.length > 0) {
    parts.push(
      table(
        ["CLAVE", "COMENTARIO", "DE"],
        comments.map(({ key, excerpt, author, automated }) => [
          key,
          excerpt,
          automated ? "Automatización" : (author ?? "Alguien"),
        ]),
      ),
    );
  }
  return parts.length === 0 ? "No se ha encontrado nada.\n" : parts.join("\n");
}

/** Las de la cuenta, de cualquier workspace, las últimas primero. `before` sigue donde se quedó. */
export async function notificationRows(opened: Session, most: number, from?: string) {
  const session = opened.within(null);
  const notifications: Notification[] = [];
  let cursor = from ?? null;
  for (;;) {
    const page = await session.read((api) => api.notifications.list.query({ cursor }));
    notifications.push(...page.notifications);
    const more = notifications.length > most || page.before !== null;
    if (notifications.length >= most || page.before === null) {
      const shown = notifications.slice(0, most);
      return {
        timeZone: page.timeZone,
        list: {
          notifications: shown,
          truncated: more,
          before: more ? (shown.at(-1)?.notificationId ?? null) : null,
        },
      };
    }
    cursor = page.before;
  }
}

/** Repetirlo no cambia nada. */
export async function readNotification(opened: Session, id: string) {
  await opened
    .within(null)
    .write(
      (api) => api.notifications.markRead.mutate({ notificationId: id }),
      `No existe la notificación ${plain(id)}.`,
    );
  return { notificationId: id, read: true };
}

const DID: Record<NotificationKind, string> = {
  mention: "te mencionó en un comentario",
  assignment: "te asignó una tarea",
  reply: "respondió en un hilo en el que escribiste",
  comment: "comentó en una tarea que observas",
  task_moved: "cambió de columna una tarea que observas",
  due_soon: "te recuerda que vence pronto",
  shared: "te dio acceso",
  automation: "te avisa de una tarea",
  automation_paused: "pausó una automatización",
};
const whoOf = ({ actorName, client }: Notification) =>
  client === "automation" ? "Automatización" : client === "system" ? "Foco" : actorName;

export const notificationLines = (notifications: readonly Notification[], timeZone: string) =>
  table(
    ["", "CUÁNDO", "QUÉ", "DÓNDE", "ID"],
    notifications.map((one) => [
      one.read ? "" : "●",
      Temporal.Instant.from(one.createdAt)
        .toZonedDateTimeISO(timeZone)
        .toPlainDateTime()
        .toString({ smallestUnit: "minute" })
        .replace("T", " "),
      `${whoOf(one) ?? "Alguien"} ${DID[one.kind]}${one.columnName === null ? "" : `: ${one.columnName}`}`,
      one.resource.type === "task"
        ? `${one.resource.key} ${one.resource.title}`
        : one.resource.name,
      one.notificationId,
    ]),
  );
