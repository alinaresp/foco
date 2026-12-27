// Campos personalizados (TRD §5, D115): se definen en un proyecto y cada tarea guarda su valor. La
// base comprueba que el valor es de la clase de su campo y que campo y tarea son del mismo workspace.
// Que el campo sea del proyecto de la tarea lo comprueba quien escribe: al transferirla, los valores
// del proyecto de origen se quedan guardados.
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  FIELD_TYPES,
  type FieldOption,
  type FieldType,
  type FieldValue,
} from "../../schemas/field";
import { projects, tasks } from "./work";

const TYPES = sql.raw(FIELD_TYPES.map((type) => `'${type}'`).join(", "));

export const customFieldDefs = pgTable(
  "custom_field_defs",
  {
    id: uuid("id")
      .default(sql`uuidv7()`)
      .primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    type: text("type").$type<FieldType>().notNull(),
    /** Las de una lista, en su orden; vacías en los demás. */
    options: jsonb("options")
      .$type<FieldOption[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "custom_field_defs_project_fk",
      columns: [table.projectId, table.workspaceId],
      foreignColumns: [projects.id, projects.workspaceId],
    }).onDelete("cascade"),
    // «Cliente» y «cliente» son el mismo campo.
    uniqueIndex("custom_field_defs_project_name_unique").on(
      table.projectId,
      sql`lower(${table.name})`,
    ),
    // Destino de la clave compuesta: un valor dice también su workspace y su tipo.
    unique("custom_field_defs_id_workspace_type_unique").on(
      table.id,
      table.workspaceId,
      table.type,
    ),
    check("custom_field_defs_type_valid", sql`${table.type} IN (${TYPES})`),
    check(
      "custom_field_defs_options_valid",
      sql`jsonb_typeof(${table.options}) = 'array'
        AND (${table.type} = 'select') = (${table.options} <> '[]'::jsonb)`,
    ),
  ],
);

export const customFieldValues = pgTable(
  "custom_field_values",
  {
    taskId: uuid("task_id").notNull(),
    fieldId: uuid("field_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    type: text("type").$type<FieldType>().notNull(),
    /** Se lee con `storedValue` (work/fields.ts), nunca como columna: Drizzle vuelve a interpretar
     * un texto, y «123» llegaría como número. */
    value: jsonb("value").$type<FieldValue>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.fieldId] }),
    foreignKey({
      name: "custom_field_values_task_fk",
      columns: [table.taskId, table.workspaceId],
      foreignColumns: [tasks.id, tasks.workspaceId],
    }).onDelete("cascade"),
    foreignKey({
      name: "custom_field_values_field_fk",
      columns: [table.fieldId, table.workspaceId, table.type],
      foreignColumns: [customFieldDefs.id, customFieldDefs.workspaceId, customFieldDefs.type],
    }).onDelete("cascade"),
    index("custom_field_values_field_idx").on(table.fieldId),
    check(
      "custom_field_values_value_typed",
      sql`jsonb_typeof(${table.value}) = CASE ${table.type}
        WHEN 'number' THEN 'number' WHEN 'checkbox' THEN 'boolean' ELSE 'string' END`,
    ),
  ],
);
