// Las series a las que quizá les toca crear su siguiente tarea. Lo pide el worker cada pocos segundos; si de
// verdad toca lo decide cada una al ejecutarse, con su tarea bloqueada.
import { and, asc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { user } from "../../db/schema/auth";
import { recurrences } from "../../db/schema/recurrences";
import { boards, columns, projects, tasks } from "../../db/schema/work";
import { calendarAt } from "../../work/calendar";
import { readUseCase } from "../define";

/** La zona más adelantada: antes de que sea ese día allí, no lo es en ninguna. */
const FIRST_ZONE = "Pacific/Kiritimati";

export const dueRecurrences = readUseCase(
  "recurrences.due",
  async (tx, input: { now?: Temporal.Instant }): Promise<string[]> => {
    const now = input.now ?? Temporal.Now.instant();
    const rows = await tx
      .select({
        id: recurrences.id,
        mode: recurrences.mode,
        nextDate: recurrences.nextDate,
        timeZone: user.timezone,
      })
      .from(recurrences)
      .innerJoin(tasks, eq(tasks.id, recurrences.taskId))
      .innerJoin(columns, eq(columns.id, tasks.columnId))
      .innerJoin(boards, eq(boards.id, tasks.boardId))
      .innerJoin(projects, eq(projects.id, boards.projectId))
      .leftJoin(user, eq(user.id, recurrences.createdBy))
      .where(
        and(
          isNull(tasks.deletedAt),
          isNull(projects.archivedAt),
          or(
            and(eq(recurrences.mode, "done"), inArray(columns.category, ["done", "closed"])),
            and(
              eq(recurrences.mode, "date"),
              lte(recurrences.nextDate, calendarAt(FIRST_ZONE, now).today.toString()),
            ),
          ),
        ),
      )
      .orderBy(asc(recurrences.nextDate), asc(recurrences.id));
    return rows
      .filter(
        ({ mode, nextDate, timeZone }) =>
          mode === "done" ||
          Temporal.PlainDate.compare(nextDate, calendarAt(timeZone ?? "UTC", now).today) <= 0,
      )
      .map(({ id }) => id);
  },
);
