// Las tareas de cuyo vencimiento quizá toca avisar a algún asignado. Lo pide el worker cada minuto; a quién lo
// decide `notifications.remind`, con la tarea bloqueada.
import { and, between, eq, isNull, notExists, notInArray, sql } from "drizzle-orm";
import { user } from "../../db/schema/auth";
import { dueNotices } from "../../db/schema/notifications";
import { boards, columns, projects, taskAssignees, tasks } from "../../db/schema/work";
import { isDueSoon } from "../../notifications/due";
import { readUseCase } from "../define";

export const dueReminders = readUseCase(
  "notifications.due",
  async (tx, input: { now?: Temporal.Instant }): Promise<string[]> => {
    const now = input.now ?? Temporal.Now.instant();
    // Con holgura para cualquier zona: en unas aún es ayer, y en otras ya es mañana.
    const day = now.toZonedDateTimeISO("UTC").toPlainDate();
    const rows = await tx
      .select({
        taskId: tasks.id,
        dueDate: sql<string>`${tasks.dueDate}`,
        dueTime: tasks.dueTime,
        timeZone: user.timezone,
      })
      .from(tasks)
      .innerJoin(columns, eq(columns.id, tasks.columnId))
      .innerJoin(boards, eq(boards.id, tasks.boardId))
      .innerJoin(projects, eq(projects.id, boards.projectId))
      .innerJoin(taskAssignees, eq(taskAssignees.taskId, tasks.id))
      .innerJoin(user, eq(user.id, taskAssignees.userId))
      .where(
        and(
          between(
            tasks.dueDate,
            day.subtract({ days: 1 }).toString(),
            day.add({ days: 2 }).toString(),
          ),
          isNull(tasks.deletedAt),
          isNull(projects.archivedAt),
          notInArray(columns.category, ["done", "closed"]),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(dueNotices)
              .where(
                and(
                  eq(dueNotices.taskId, tasks.id),
                  eq(dueNotices.userId, taskAssignees.userId),
                  eq(dueNotices.dueDate, tasks.dueDate),
                  sql`${dueNotices.dueTime} IS NOT DISTINCT FROM ${tasks.dueTime}`,
                ),
              ),
          ),
        ),
      );
    return [
      ...new Set(
        rows.filter((row) => isDueSoon(row, row.timeZone, now)).map(({ taskId }) => taskId),
      ),
    ];
  },
);
