// Dependencias entre tareas (TRD §5, D116): una como mucho entre dos tareas, de un solo workspace.
// Eliminar para siempre una de las dos se la lleva.
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { DEPENDENCY_TYPES, type DependencyType } from "../../schemas/dependency";
import { tasks } from "./work";

const TYPES = sql.raw(DEPENDENCY_TYPES.map((type) => `'${type}'`).join(", "));

export const taskDependencies = pgTable(
  "task_dependencies",
  {
    fromTaskId: uuid("from_task_id").notNull(),
    toTaskId: uuid("to_task_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    type: text("type").$type<DependencyType>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.fromTaskId, table.toTaskId] }),
    // Las dos claves llevan el mismo workspace: una dependencia nunca sale de él.
    foreignKey({
      name: "task_dependencies_from_fk",
      columns: [table.fromTaskId, table.workspaceId],
      foreignColumns: [tasks.id, tasks.workspaceId],
    }).onDelete("cascade"),
    foreignKey({
      name: "task_dependencies_to_fk",
      columns: [table.toTaskId, table.workspaceId],
      foreignColumns: [tasks.id, tasks.workspaceId],
    }).onDelete("cascade"),
    uniqueIndex("task_dependencies_pair_unique").on(
      sql`least(${table.fromTaskId}, ${table.toTaskId})`,
      sql`greatest(${table.fromTaskId}, ${table.toTaskId})`,
    ),
    index("task_dependencies_to_idx").on(table.toTaskId),
    check("task_dependencies_type_valid", sql`${table.type} IN (${TYPES})`),
    check("task_dependencies_not_self", sql`${table.fromTaskId} <> ${table.toTaskId}`),
  ],
);
