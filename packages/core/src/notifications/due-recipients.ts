// A quiénes de los de un `task.due_soon` les sirve aún el aviso: se mira al crearlo y otra vez al mandar su email,
// que pueden llegar tarde. La tarea sigue abierta, en un proyecto sin archivar, vence cuando decía, es suya y no
// ha llegado su día o su hora. Quién puede leerla lo mira quien llama.
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { user } from "../db/schema/auth";
import { dueNotices } from "../db/schema/notifications";
import { boards, columns, projects, taskAssignees, tasks } from "../db/schema/work";
import type { StoredEvent } from "../events/outbox";
import { isDueSoon } from "./due";

export type DueEvent = Extract<StoredEvent, { type: "task.due_soon" }>;

export async function dueRecipients(
  tx: Tx,
  event: DueEvent,
  now: Temporal.Instant,
): Promise<string[]> {
  if (event.taskId === null) return [];
  const { dueDate, dueTime } = event.payload;
  const rows = await tx
    .select({ userId: taskAssignees.userId, timeZone: user.timezone })
    .from(tasks)
    .innerJoin(columns, eq(columns.id, tasks.columnId))
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(projects, eq(projects.id, boards.projectId))
    .innerJoin(taskAssignees, eq(taskAssignees.taskId, tasks.id))
    .innerJoin(user, eq(user.id, taskAssignees.userId))
    // Lo apuntado es de este evento: si se soltó y se encoló otro, avisa ese.
    .innerJoin(
      dueNotices,
      and(eq(dueNotices.eventId, event.id), eq(dueNotices.userId, taskAssignees.userId)),
    )
    .where(
      and(
        eq(tasks.id, event.taskId),
        eq(tasks.dueDate, dueDate),
        sql`${tasks.dueTime} IS NOT DISTINCT FROM ${dueTime}::time`,
        isNull(projects.archivedAt),
        notInArray(columns.category, ["done", "closed"]),
      ),
    );
  return rows
    .filter(({ timeZone }) => isDueSoon({ dueDate, dueTime }, timeZone, now))
    .map(({ userId }) => userId);
}
