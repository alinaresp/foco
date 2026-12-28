// Cómo se ve lo que se repite una tarea. Quien llama ya ha autorizado leerla.
import { eq } from "drizzle-orm";
import type { Tx } from "../db/client";
import { recurrences } from "../db/schema/recurrences";
import { parseRule, type RecurrenceMode, type RecurrenceRule } from "../schemas/recurrence";
import { nextDate } from "./dates";

export interface TaskRecurrence {
  rule: RecurrenceRule;
  mode: RecurrenceMode;
  /** La fecha de la siguiente: al terminar esta, si se terminase hoy. */
  nextDate: string;
}

export async function recurrenceOf(
  tx: Tx,
  taskId: string,
  today: Temporal.PlainDate,
): Promise<TaskRecurrence | null> {
  const [row] = await tx.select().from(recurrences).where(eq(recurrences.taskId, taskId));
  const rule = row === undefined ? null : parseRule(row.rule);
  if (row === undefined || rule === null) return null;
  const { mode } = row;
  const next =
    mode === "date" ? null : nextDate(rule, Temporal.PlainDate.from(row.occurrenceDate), today);
  return { rule, mode, nextDate: next?.toString() ?? row.nextDate };
}
