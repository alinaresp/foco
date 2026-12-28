// Reglas de automatización (TRD §5, D118): de un proyecto. Lo que dice la regla se valida con su esquema
// al guardarla y otra vez al ejecutarla: la base solo guarda su forma.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { AutomationRule } from "../../schemas/automation";
import { user } from "./auth";
import { events } from "./events";
import { projects, tasks } from "./work";

export const automations = pgTable(
  "automations",
  {
    id: uuid("id")
      .default(sql`uuidv7()`)
      .primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    rule: jsonb("rule").$type<AutomationRule>().notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    /** Se paró sola: quien la creó perdió el permiso para lo que hace. */
    paused: boolean("paused").default(false).notNull(),
    /** Con sus permisos actúa. Nulo si la cuenta ya no existe: entonces no puede hacer nada. */
    createdBy: uuid("created_by").references(() => user.id, { onDelete: "set null" }),
    /** Cuándo le toca, si es por horario. */
    nextAt: timestamp("next_at", { withTimezone: true, mode: "string" }),
    /** Con qué zona horaria se calculó: si quien la creó se cambia de zona, se vuelve a calcular. */
    nextZone: text("next_zone"),
    /** La última hora a la que se disparó: ese día, en la zona que sea, ya no le toca otra vez. */
    lastAt: timestamp("last_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "automations_project_fk",
      columns: [table.projectId, table.workspaceId],
      foreignColumns: [projects.id, projects.workspaceId],
    }).onDelete("cascade"),
    index("automations_project_idx").on(table.projectId),
    index("automations_created_by_idx").on(table.createdBy),
    check("automations_paused_is_off", sql`NOT (${table.paused} AND ${table.enabled})`),
    check("automations_rule_object", sql`jsonb_typeof(${table.rule}) = 'object'`),
  ],
);

/** Por qué vencimientos se disparó ya una regla de vencimiento próximo en cada tarea (D122). */
export const automationDueTasks = pgTable(
  "automation_due_tasks",
  {
    automationId: uuid("automation_id")
      .notNull()
      .references(() => automations.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    dueTime: time("due_time"),
  },
  (table) => [
    unique("automation_due_tasks_once")
      .on(table.automationId, table.taskId, table.dueDate, table.dueTime)
      .nullsNotDistinct(),
    index("automation_due_tasks_task_idx").on(table.taskId),
  ],
);

export const RUN_OUTCOMES = ["done", "failed", "paused", "cut"] as const;

/** Cada vez que una regla se ejecutó por un evento, y cómo acabó. Que no tocara no se guarda. */
export const automationRuns = pgTable(
  "automation_runs",
  {
    id: uuid("id")
      .default(sql`uuidv7()`)
      .primaryKey(),
    /** Nula si se borró: sus ejecuciones siguen contando para el tope de su cadena. */
    automationId: uuid("automation_id").references(() => automations.id, { onDelete: "set null" }),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    /** Nula si la tarea ya no existe. */
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    /** El evento que empezó la cadena: el mismo, si lo hizo una persona. */
    chainId: uuid("chain_id").notNull(),
    outcome: text("outcome").$type<(typeof RUN_OUTCOMES)[number]>().notNull(),
    /** Por qué no hizo nada. */
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Un job repetido no la ejecuta dos veces.
    unique("automation_runs_once").on(table.automationId, table.eventId),
    index("automation_runs_latest_idx").on(table.automationId, table.id),
    index("automation_runs_chain_idx").on(table.chainId),
    index("automation_runs_event_idx").on(table.eventId),
    index("automation_runs_task_idx").on(table.taskId),
    check(
      "automation_runs_outcome_valid",
      sql`${table.outcome} IN (${sql.raw(RUN_OUTCOMES.map((one) => `'${one}'`).join(", "))})`,
    ),
    check(
      "automation_runs_reason_unless_done",
      sql`(${table.reason} IS NULL) = (${table.outcome} = 'done')`,
    ),
  ],
);
