// Tareas que se repiten (TRD §5, D120): una fila por serie, siempre en su última tarea. Al crear la
// siguiente, la fila pasa a ella en la misma transacción.
import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { RECURRENCE_MODES, type RecurrenceMode } from "../../schemas/recurrence";
import { user } from "./auth";
import { tasks } from "./work";

export const recurrences = pgTable(
  "recurrences",
  {
    id: uuid("id")
      .default(sql`uuidv7()`)
      .primaryKey(),
    /** Eliminarla para siempre acaba con la serie. */
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    rule: text("rule").notNull(),
    mode: text("mode").$type<RecurrenceMode>().notNull(),
    /** Qué fecha de la serie es su tarea, aunque luego se le cambie el vencimiento. */
    occurrenceDate: date("occurrence_date", { mode: "string" }).notNull(),
    /** La que sigue a esa. */
    nextDate: date("next_date", { mode: "string" }).notNull(),
    /** Cuántas creó el último día que creó alguna. */
    ranOn: date("ran_on", { mode: "string" }),
    ranTimes: integer("ran_times").default(0).notNull(),
    /** En su zona se mira qué día es; UTC si la cuenta ya no existe. */
    createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("recurrences_task_unique").on(table.taskId),
    index("recurrences_next_idx").on(table.nextDate),
    index("recurrences_created_by_idx").on(table.createdBy),
    check(
      "recurrences_mode_valid",
      sql`${table.mode} IN (${sql.raw(RECURRENCE_MODES.map((one) => `'${one}'`).join(", "))})`,
    ),
    check("recurrences_next_after", sql`${table.nextDate} > ${table.occurrenceDate}`),
  ],
);
