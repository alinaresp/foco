// Avisar a los asignados de que su tarea está a punto de vencer (PRD §11, DP-29), a cada uno a su hora y una
// vez por vencimiento. Con la tarea bloqueada: otro worker, o un reintento, ya lo encuentra apuntado. El
// evento lleva a quién; el aviso lo crea `events.process`, si aún puede leerla.
import { and, eq, sql } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { user } from "../../db/schema/auth";
import { dueNotices } from "../../db/schema/notifications";
import { columns, taskAssignees, tasks } from "../../db/schema/work";
import { Conflict, NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { isDueSoon } from "../../notifications/due";
import { shortTime, writableTask } from "../../work/tasks";
import { NothingChanged, writeUseCase } from "../define";

const SYSTEM: Actor = { via: "system" };

/** A cuántos se avisa. */
export const remindDue = writeUseCase(
  "notifications.remind",
  async ({ tx, emit }, input: { taskId: string; now?: Temporal.Instant }): Promise<number> => {
    const now = input.now ?? Temporal.Now.instant();
    const task = await writableTask(tx, SYSTEM, input.taskId).catch((error: unknown) => {
      // Se fue, está en la papelera, se archivó su proyecto o se está transfiriendo.
      const gone = error instanceof NotFound || error instanceof Conflict;
      throw gone ? new NothingChanged(0) : error;
    });
    const rows = await tx
      .select({
        userId: taskAssignees.userId,
        timeZone: user.timezone,
        dueDate: tasks.dueDate,
        dueTime: tasks.dueTime,
        category: columns.category,
        told: sql<boolean>`${dueNotices.taskId} IS NOT NULL`,
      })
      .from(tasks)
      .innerJoin(columns, eq(columns.id, tasks.columnId))
      .innerJoin(taskAssignees, eq(taskAssignees.taskId, tasks.id))
      .innerJoin(user, eq(user.id, taskAssignees.userId))
      .leftJoin(
        dueNotices,
        and(
          eq(dueNotices.taskId, tasks.id),
          eq(dueNotices.userId, taskAssignees.userId),
          eq(dueNotices.dueDate, tasks.dueDate),
          sql`${dueNotices.dueTime} IS NOT DISTINCT FROM ${tasks.dueTime}`,
        ),
      )
      .where(eq(tasks.id, task.taskId))
      .orderBy(taskAssignees.userId);
    const first = rows[0];
    if (first === undefined || first.dueDate === null) throw new NothingChanged(0);
    if (first.category === "done" || first.category === "closed") throw new NothingChanged(0);
    const { dueDate, dueTime } = first;
    const userIds = rows
      .filter(({ told, timeZone }) => !told && isDueSoon({ dueDate, dueTime }, timeZone, now))
      .map(({ userId }) => userId);
    if (userIds.length === 0) throw new NothingChanged(0);
    const { id: eventId } = await emit({
      type: "task.due_soon",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(SYSTEM),
      payload: { title: task.title, dueDate, dueTime: shortTime(dueTime), userIds },
    });
    await tx
      .insert(dueNotices)
      .values(
        userIds.map((userId) => ({ taskId: task.taskId, userId, dueDate, dueTime, eventId })),
      );
    return userIds.length;
  },
);
