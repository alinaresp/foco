// Cómo se ve lo que se repite una tarea. Quien llama ya ha autorizado leerla.
import { eq } from "drizzle-orm";
import type { Tx } from "../db/client";
import { recurrences } from "../db/schema/recurrences";
import { parseRule, type RecurrenceMode, type RecurrenceRule } from "../schemas/recurrence";
import { accountCalendar } from "../work/calendar";
import { nextDate } from "./dates";

export interface TaskRecurrence {
  /** Para cambiar esta y no otra. */
  seriesId: string;
  rule: RecurrenceRule;
  mode: RecurrenceMode;
  /** La fecha de la siguiente: al terminar esta, si se terminase hoy. */
  nextDate: string;
}

export async function recurrenceOf(
  tx: Tx,
  taskId: string,
  now?: Temporal.Instant,
): Promise<TaskRecurrence | null> {
  const [row] = await tx.select().from(recurrences).where(eq(recurrences.taskId, taskId));
  const rule = row === undefined ? null : parseRule(row.rule);
  if (row === undefined || rule === null) return null;
  const { id: seriesId, mode } = row;
  // El día de quien la puso, como al crearla: quien mira puede estar ya en otro.
  const { today } = await accountCalendar(tx, row.createdBy, now);
  const next =
    mode === "date" ? null : nextDate(rule, Temporal.PlainDate.from(row.occurrenceDate), today);
  return { seriesId, rule, mode, nextDate: next?.toString() ?? row.nextDate };
}
