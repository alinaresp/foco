// Crear la siguiente tarea de una serie, si le toca (PRD §13, D120). Lo hace el sistema, con la tarea de
// ahora bloqueada: la serie pasa a la nueva en la misma transacción, así que otro worker, o un reintento,
// ya no la encuentra en la anterior (recurrence.tick-creates-once).
import { and, asc, eq, sql } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { loadReadAccess } from "../../auth/read-access";
import type { Tx } from "../../db/client";
import { customFieldDefs, customFieldValues } from "../../db/schema/fields";
import { recurrences } from "../../db/schema/recurrences";
import {
  checklistItems,
  checklists,
  tags,
  taskAssignees,
  tasks,
  taskTags,
} from "../../db/schema/work";
import { Conflict, NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { latestDate, nextDate } from "../../recurrences/dates";
import { parseRule } from "../../schemas/recurrence";
import { accountCalendar } from "../../work/calendar";
import { columnsOf } from "../../work/columns";
import { type ResolvedTask, resolveTask, shortTime, writableTask } from "../../work/tasks";
import { NothingChanged, writeUseCase } from "../define";
import { createTask } from "../tasks/create";
import { setAssignees } from "../tasks/set-assignees";

const SYSTEM: Actor = { via: "system" };
/** Una regla que termina cada tarea nueva crearía otra sin parar: el resto, al día siguiente. */
const PER_DAY = 10;

/** Las fechas de la siguiente: la de la serie, con la misma distancia entre inicio y vencimiento. */
function datesFor(
  task: { startDate: string | null; dueDate: string | null },
  day: Temporal.PlainDate,
): { startDate: string | null; dueDate: string | null } {
  if (task.dueDate === null) {
    return task.startDate === null
      ? { startDate: null, dueDate: day.toString() }
      : { startDate: day.toString(), dueDate: null };
  }
  const before =
    task.startDate === null
      ? null
      : Temporal.PlainDate.from(task.startDate).until(task.dueDate, { largestUnit: "day" });
  return {
    startDate: before === null ? null : day.subtract(before).toString(),
    dueDate: day.toString(),
  };
}

/** Lo demás que la define. Los asignados y los campos que ya no tocan se quedan atrás. */
async function copyRest(tx: Tx, from: ResolvedTask, taskId: string): Promise<void> {
  const to = await resolveTask(tx, taskId);
  // Bloqueados: uno que se está borrando se espera y se queda atrás, en vez de romper la copia.
  await tx.execute(sql`INSERT INTO ${taskTags} (task_id, tag_id, workspace_id)
    SELECT ${to.taskId}, ${taskTags.tagId}, ${taskTags.workspaceId} FROM ${taskTags}
    JOIN ${tags} ON ${tags.id} = ${taskTags.tagId}
    WHERE ${taskTags.taskId} = ${from.taskId}
    FOR KEY SHARE OF ${tags}`);
  // Copiado en la base: leído aquí, un texto podría volver como número.
  await tx.execute(sql`INSERT INTO ${customFieldValues} (task_id, field_id, workspace_id, type, value)
    SELECT ${to.taskId}, ${customFieldValues.fieldId}, ${customFieldValues.workspaceId},
      ${customFieldValues.type}, ${customFieldValues.value}
    FROM ${customFieldValues}
    JOIN ${customFieldDefs} ON ${customFieldDefs.id} = ${customFieldValues.fieldId}
    WHERE ${customFieldValues.taskId} = ${from.taskId}
      AND ${customFieldDefs.projectId} = ${from.projectId}`);
  const lists = await tx
    .select({ id: checklists.id, title: checklists.title, position: checklists.position })
    .from(checklists)
    .where(eq(checklists.taskId, from.taskId))
    .orderBy(asc(checklists.position), asc(checklists.id));
  for (const { id, title, position } of lists) {
    const [list] = await tx
      .insert(checklists)
      .values({ taskId: to.taskId, title, position })
      .returning({ id: checklists.id });
    await tx.execute(sql`INSERT INTO ${checklistItems} (checklist_id, text, position)
      SELECT ${list!.id}, ${checklistItems.text}, ${checklistItems.position} FROM ${checklistItems}
      WHERE ${checklistItems.checklistId} = ${id}
      ORDER BY ${checklistItems.position}, ${checklistItems.id}`);
  }
  const assigned = await tx
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(eq(taskAssignees.taskId, from.taskId));
  const people = assigned.map(({ userId }) => userId);
  const access = await loadReadAccess(tx, people, [to.workspaceId]);
  const userIds = people.filter((userId) => access.reads(userId, to));
  if (userIds.length > 0) await setAssignees(tx, { actor: SYSTEM, taskId: to.taskId, userIds });
}

const nothing = () => new NothingChanged<string | null>(null);

/** El id de la tarea nueva; `null` si no tocaba. */
export const runRecurrence = writeUseCase(
  "recurrences.run",
  async (
    { tx, emit },
    input: { recurrenceId: string; now?: Temporal.Instant },
  ): Promise<string | null> => {
    const mine = eq(recurrences.id, input.recurrenceId);
    const [found] = await tx.select({ taskId: recurrences.taskId }).from(recurrences).where(mine);
    if (found === undefined) throw nothing();
    const task = await writableTask(tx, SYSTEM, found.taskId).catch((error: unknown) => {
      // Se fue, está en la papelera, se archivó su proyecto o se está transfiriendo: en otra pasada.
      throw error instanceof NotFound || error instanceof Conflict ? nothing() : error;
    });
    // Con la tarea bloqueada: quien esperaba detrás de otra ejecución ya no la encuentra aquí.
    const [series] = await tx
      .select()
      .from(recurrences)
      .where(and(mine, eq(recurrences.taskId, task.taskId)));
    if (series === undefined) throw nothing();

    const { today } = await accountCalendar(tx, series.createdBy, input.now);
    const times = series.ranOn === today.toString() ? series.ranTimes : 0;
    if (times >= PER_DAY) throw nothing();
    const boardColumns = await columnsOf(tx, task.boardId);
    const finished = (category: string | undefined) => category === "done" || category === "closed";
    // En una de terminadas nacería ya hecha.
    const column = boardColumns.find(({ category }) => !finished(category));
    if (column === undefined) throw nothing();

    const rule = parseRule(series.rule);
    if (rule === null) throw new Error("recurrences.run: regla guardada que no vale");
    const from = Temporal.PlainDate.from(series.occurrenceDate);
    let day: Temporal.PlainDate | null;
    if (series.mode === "done") {
      if (!finished(boardColumns.find(({ id }) => id === task.columnId)?.category)) throw nothing();
      day = nextDate(rule, from, today);
    } else {
      if (Temporal.PlainDate.compare(series.nextDate, today) > 0) throw nothing();
      day = latestDate(rule, from, today);
    }
    if (day === null) throw nothing();

    const [row] = await tx
      .select({
        title: tasks.title,
        descriptionMd: tasks.descriptionMd,
        priority: tasks.priority,
        startDate: tasks.startDate,
        startTime: tasks.startTime,
        dueDate: tasks.dueDate,
        dueTime: tasks.dueTime,
        estimateMinutes: tasks.estimateMinutes,
      })
      .from(tasks)
      .where(eq(tasks.id, task.taskId));
    const { startTime, dueTime, priority, ...same } = row!;
    const { taskId } = await createTask(tx, {
      actor: SYSTEM,
      boardId: task.boardId,
      columnId: column.id,
      ...same,
      priority: priority as "none",
      startTime: shortTime(startTime),
      dueTime: shortTime(dueTime),
      ...datesFor(row!, day),
    });
    await copyRest(tx, task, taskId);

    const next = nextDate(rule, day, day);
    // Tras el último día que admite una fecha no hay más.
    if (next === null) await tx.delete(recurrences).where(mine);
    else {
      await tx
        .update(recurrences)
        .set({
          taskId,
          occurrenceDate: day.toString(),
          nextDate: next.toString(),
          ranOn: today.toString(),
          ranTimes: times + 1,
        })
        .where(mine);
    }
    await emit({
      type: "task.recurred",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(SYSTEM),
      payload: { title: task.title },
    });
    return taskId;
  },
);
