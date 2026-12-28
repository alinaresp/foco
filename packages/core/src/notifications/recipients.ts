// A quién se avisa de un evento, y de qué (PRD §11): una sola vez a cada persona, por lo que más le
// toca, y nunca a quien actuó. Se decide con lo que hay al procesarlo, no con lo que había al ocurrir:
// solo cuenta quien puede leer el recurso ahora (notifications.no-leak-to-guest), y un comentario que ya
// se borró, una mención que se quitó o una asignación que se deshizo ya no avisan.
import { and, eq, inArray, or } from "drizzle-orm";
import type { Tx } from "../db/client";
import { member, user } from "../db/schema/auth";
import { comments, mentions, taskWatchers } from "../db/schema/comments";
import { columns, taskAssignees, tasks } from "../db/schema/work";
import { taskReaders } from "../comments/mentions";
import { NotFound } from "../errors";
import type { StoredEvent } from "../events/outbox";
import { readersOf } from "../work/people";
import { resolveProject } from "../work/resolve";
import { type ResolvedTask, resolveTask, shortTime } from "../work/tasks";
import { isDueSoon } from "./due";
import type { NotificationKind } from "./values";

export interface Notices {
  projectId: string | null;
  taskId: string | null;
  commentId: string | null;
  to: { userId: string; kind: NotificationKind }[];
}

type CommentEvent = Extract<StoredEvent, { type: "comment.created" | "comment.updated" }>;

/** Los de un tipo, por orden: el primero de una persona es el que cuenta. */
type Candidates = [NotificationKind, readonly string[]][];

const ids = (rows: readonly { userId: string | null }[]) =>
  rows.flatMap(({ userId }) => (userId === null ? [] : [userId]));

const watchersOf = async (tx: Tx, taskId: string) =>
  ids(
    await tx
      .select({ userId: taskWatchers.userId })
      .from(taskWatchers)
      .where(eq(taskWatchers.taskId, taskId)),
  );

/** `null` si el comentario ya no está. */
async function ofComment(
  tx: Tx,
  event: CommentEvent,
  task: ResolvedTask,
): Promise<Candidates | null> {
  const { commentId, parentId, mentioned } = event.payload;
  // Bloqueado: no se borra entre que se mira y se avisa de él.
  const [comment] = await tx
    .select({ deletedAt: comments.deletedAt })
    .from(comments)
    .where(and(eq(comments.id, commentId), eq(comments.taskId, task.taskId)))
    .for("key share");
  if (comment === undefined || comment.deletedAt !== null) return null;
  const still = new Set(
    ids(
      await tx
        .select({ userId: mentions.userId })
        .from(mentions)
        .where(eq(mentions.commentId, commentId)),
    ),
  );
  // Se menciona a quien puede comentar (CONTEXT): quien ya solo mira la tarea se entera como lector.
  const commenters = new Set(ids(await taskReaders(tx, task, "comment")));
  const named: Candidates = [
    ["mention", mentioned.filter((userId) => still.has(userId) && commenters.has(userId))],
  ];
  // Reescribirlo no es comentar otra vez.
  if (event.type === "comment.updated") return named;
  const thread =
    parentId === null
      ? []
      : ids(
          await tx
            .selectDistinct({ userId: comments.authorId })
            .from(comments)
            .where(or(eq(comments.id, parentId), eq(comments.parentId, parentId))),
        );
  return [...named, ["reply", thread], ["comment", await watchersOf(tx, task.taskId)]];
}

async function ofTask(
  tx: Tx,
  event: StoredEvent,
  task: ResolvedTask,
  now: Temporal.Instant,
): Promise<{ commentId: string | null; candidates: Candidates } | null> {
  switch (event.type) {
    case "comment.created":
    case "comment.updated": {
      const candidates = await ofComment(tx, event, task);
      return candidates && { commentId: event.payload.commentId, candidates };
    }
    case "task.assignees_changed": {
      const now = new Set(
        ids(
          await tx
            .select({ userId: taskAssignees.userId })
            .from(taskAssignees)
            .where(eq(taskAssignees.taskId, task.taskId)),
        ),
      );
      const added = event.payload.added.filter((userId) => now.has(userId));
      return { commentId: null, candidates: [["assignment", added]] };
    }
    case "task.moved": {
      // Las que mueve el sistema son las de una columna borrada: pueden ser cientos.
      const { fromColumnId, toColumnId } = event.payload;
      if (event.actorClient === "system" || fromColumnId === toColumnId) return null;
      return { commentId: null, candidates: [["task_moved", await watchersOf(tx, task.taskId)]] };
    }
    case "automation.notified":
      return { commentId: null, candidates: [["automation", event.payload.userIds]] };
    case "task.due_soon": {
      const { dueDate, dueTime, userIds } = event.payload;
      const [current] = await tx
        .select({ dueDate: tasks.dueDate, dueTime: tasks.dueTime, category: columns.category })
        .from(tasks)
        .innerJoin(columns, eq(columns.id, tasks.columnId))
        .where(eq(tasks.id, task.taskId));
      // Se terminó, o vence otro día: de ese se avisará a su hora.
      if (current === undefined || ["done", "closed"].includes(current.category)) return null;
      if (current.dueDate !== dueDate || shortTime(current.dueTime) !== dueTime) return null;
      const assigned = await tx
        .select({ userId: taskAssignees.userId, timeZone: user.timezone })
        .from(taskAssignees)
        .innerJoin(user, eq(user.id, taskAssignees.userId))
        .where(eq(taskAssignees.taskId, task.taskId));
      // Procesado tarde, pudo llegar ya su día o su hora.
      const still = assigned
        .filter(
          ({ userId, timeZone }) =>
            userIds.includes(userId) && isDueSoon({ dueDate, dueTime }, timeZone, now),
        )
        .map(({ userId }) => userId);
      return { commentId: null, candidates: [["due_soon", still]] };
    }
    case "grant.created":
      return { commentId: null, candidates: [["shared", [event.payload.userId]]] };
    default:
      return null;
  }
}

const NOTIFIES = new Set<string>([
  "comment.created",
  "comment.updated",
  "task.assignees_changed",
  "task.moved",
  "grant.created",
  "automation.notified",
  "automation.paused",
  "task.due_soon",
] satisfies StoredEvent["type"][]);
export const notifies = (event: StoredEvent): boolean => NOTIFIES.has(event.type);

/** `null` si ya no existe. */
const orNull = <T>(found: Promise<T>): Promise<T | null> =>
  found.catch((error: unknown) => {
    if (error instanceof NotFound) return null;
    throw error;
  });

/** `null` si no hay de qué avisar. Con el workspace ya bloqueado (`lockWorkspaceForWrite`). */
export async function noticesOf(
  tx: Tx,
  event: StoredEvent,
  at: Temporal.Instant = Temporal.Now.instant(),
): Promise<Notices | null> {
  const chosen = (candidates: Candidates, readers: readonly { userId: string }[]) => {
    const allowed = new Set(readers.map(({ userId }) => userId));
    // Lo que hace una regla no lo hizo quien la creó: también se le avisa (DP-26).
    if (event.actorId !== null && event.actorClient !== "automation") allowed.delete(event.actorId);
    const to = new Map<string, NotificationKind>();
    for (const [kind, userIds] of candidates) {
      for (const userId of userIds) {
        if (allowed.has(userId) && !to.has(userId)) to.set(userId, kind);
      }
    }
    return [...to].map(([userId, kind]) => ({ userId, kind }));
  };

  if (event.type === "grant.created" && event.payload.resourceType === "project") {
    const project = await orNull(resolveProject(tx, event.payload.resourceId));
    if (project === null || project.workspaceId !== event.workspaceId) return null;
    const { projectId } = project;
    const to = chosen([["shared", [event.payload.userId]]], await readersOf(tx, project));
    return { projectId, taskId: null, commentId: null, to };
  }

  if (event.type === "automation.paused") {
    const { projectId, workspaceId } = event;
    if (projectId === null || workspaceId === null) return null;
    if ((await orNull(resolveProject(tx, projectId))) === null) return null;
    const managers = await tx
      .select({ userId: member.userId })
      .from(member)
      .where(and(eq(member.organizationId, workspaceId), inArray(member.role, ["owner", "admin"])));
    const to = managers.map(({ userId }) => ({ userId, kind: "automation_paused" as const }));
    return { projectId, taskId: null, commentId: null, to };
  }

  const taskId = event.type === "grant.created" ? event.payload.resourceId : event.taskId;
  if (taskId === null) return null;
  // Bloqueada: ni se transfiere a donde alguien no la lea ni va a la papelera mientras se decide.
  const task = await orNull(resolveTask(tx, taskId, "share"));
  if (task === null || task.trashed || task.workspaceId !== event.workspaceId) return null;
  const found = await ofTask(tx, event, task, at);
  if (found === null) return null;
  return {
    projectId: null,
    taskId: task.taskId,
    commentId: found.commentId,
    to: chosen(found.candidates, await taskReaders(tx, task)),
  };
}
