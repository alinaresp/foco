// Adjuntos (TRD §12, D104): qué archivo es de qué tarea y comentario. El contenido está en `Storage`.
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { comments } from "./comments";
import { tasks } from "./work";

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id")
      .default(sql`uuidv7()`)
      .primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    taskId: uuid("task_id").notNull(),
    /** Nulo mientras no se publica su comentario: hasta entonces solo lo ve quien lo subió. */
    commentId: uuid("comment_id"),
    uploadedBy: uuid("uploaded_by").references(() => user.id, { onDelete: "set null" }),
    /** Nombre del archivo en `Storage`: nada de lo que manda el cliente entra en él. */
    storageKey: uuid("storage_key").notNull().unique(),
    /** Como lo llamaba quien lo subió: un dato, nunca una ruta. */
    name: text("name").notNull(),
    /** El de sus primeros bytes, no el que dijo el cliente. */
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "attachments_task_same_workspace_fk",
      columns: [table.taskId, table.workspaceId],
      foreignColumns: [tasks.id, tasks.workspaceId],
    }).onDelete("cascade"),
    foreignKey({
      name: "attachments_comment_same_task_fk",
      columns: [table.commentId, table.taskId],
      foreignColumns: [comments.id, comments.taskId],
    }).onDelete("cascade"),
    index("attachments_workspace_idx").on(table.workspaceId),
    index("attachments_task_idx").on(table.taskId),
    index("attachments_comment_idx").on(table.commentId),
    index("attachments_uploaded_by_idx").on(table.uploadedBy),
    check("attachments_size_positive", sql`${table.sizeBytes} > 0`),
    check("attachments_name_not_empty", sql`${table.name} <> ''`),
  ],
);

/** Archivos cuya fila se borró, por lo que sea (también en cascada): la llena un trigger de
 * `attachments`. El archivo se conserva 24 h más, para que las copias diarias casen (TRD D41), y
 * mientras exista cuenta en la cuota. Sin claves foráneas: sobrevive a su workspace. */
export const attachmentRemovals = pgTable(
  "attachment_removals",
  {
    storageKey: uuid("storage_key").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    removedAt: instant("removed_at").defaultNow().notNull(),
  },
  (table) => [
    index("attachment_removals_workspace_idx").on(table.workspaceId),
    index("attachment_removals_removed_at_idx").on(table.removedAt),
  ],
);
