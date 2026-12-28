// Repetir una tarea (PRD §13, D120). Como de ella saldrán otras, hace falta poder escribir en el
// proyecto: quien solo tiene un grant de la tarea la cambia, pero no la repite. Una subtarea no se repite.
import { eq } from "drizzle-orm";
import { type Actor, authorize } from "../../auth/can";
import { recurrences } from "../../db/schema/recurrences";
import { tasks } from "../../db/schema/work";
import { Conflict, Invalid } from "../../errors";
import { eventActor } from "../../events/actor";
import { anchored, nextDate } from "../../recurrences/dates";
import {
  parseRule,
  RECURRENCE_MODES,
  type RecurrenceMode,
  ruleText,
} from "../../schemas/recurrence";
import { accountCalendar } from "../../work/calendar";
import { writableTask } from "../../work/tasks";
import { NothingChanged, writeUseCase } from "../define";

export const setRecurrence = writeUseCase(
  "recurrences.set",
  async (
    { tx, emit },
    input: {
      actor: Actor;
      taskId: string;
      /** RRULE; sin día de la semana o del mes, el de la fecha de la tarea. */
      rrule: string;
      mode: RecurrenceMode;
      /** La serie que se cambia, o `null` para empezar una: si ya no es esa (pasó a la siguiente tarea), se
       * rechaza. Sin decirlo, la que haya. */
      seriesId?: string | null;
      now?: Temporal.Instant;
    },
  ): Promise<void> => {
    const { actor, mode } = input;
    const parsed = parseRule(input.rrule);
    if (parsed === null) throw new Invalid("recurrence_invalid", ["rrule"]);
    if (!RECURRENCE_MODES.includes(mode)) throw new Invalid("recurrence_invalid", ["mode"]);

    const task = await writableTask(tx, actor, input.taskId);
    await authorize(tx, actor, "project.write", task);
    if (task.parentTaskId !== null) throw new Invalid("recurrence_subtask", ["taskId"]);
    const [stored] = await tx
      .select({ startDate: tasks.startDate, dueDate: tasks.dueDate })
      .from(tasks)
      .where(eq(tasks.id, task.taskId));
    const createdBy = actor.via === "system" ? null : actor.userId;
    const { today } = await accountCalendar(tx, createdBy, input.now);
    const date = stored!.dueDate ?? stored!.startDate;
    const from = date === null ? today : Temporal.PlainDate.from(date);
    const full = anchored(parsed, from);
    const next = nextDate(full, from, today);
    if (next === null) throw new Invalid("recurrence_never", ["rrule"]);

    const [before] = await tx
      .select({
        id: recurrences.id,
        rule: recurrences.rule,
        mode: recurrences.mode,
        occurrenceDate: recurrences.occurrenceDate,
      })
      .from(recurrences)
      .where(eq(recurrences.taskId, task.taskId));
    if (input.seriesId !== undefined && (before?.id ?? null) !== input.seriesId) {
      throw new Conflict("recurrence_changed");
    }
    const rule = ruleText(full);
    const occurrenceDate = from.toString();
    if (
      before?.rule === rule &&
      before.mode === mode &&
      // Sin fechas, la de la serie sigue siendo la de cuando se puso.
      (date === null || before.occurrenceDate === occurrenceDate)
    ) {
      throw new NothingChanged(undefined);
    }
    const values = { rule, mode, occurrenceDate, nextDate: next.toString(), createdBy };
    await tx
      .insert(recurrences)
      .values({ taskId: task.taskId, ...values })
      .onConflictDoUpdate({ target: recurrences.taskId, set: values });
    await emit({
      type: "task.recurrence_set",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(actor),
      payload: { title: task.title },
    });
  },
);
