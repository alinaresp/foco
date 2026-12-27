// Reglas de automatización (TRD §5, D118): de un proyecto. Lo que dice la regla se valida con su esquema
// al guardarla y otra vez al ejecutarla: la base solo guarda su forma.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { AutomationRule } from "../../schemas/automation";
import { user } from "./auth";
import { projects } from "./work";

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
