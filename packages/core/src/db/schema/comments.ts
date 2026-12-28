// Conversación de una tarea (TRD §5, D102): comentarios con respuestas de un nivel, a quién mencionan
// y quién observa la tarea.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { searchVector } from "./search-vector";
import { tasks } from "./work";

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

export const comments = pgTable(
  "comments",
  {
    id: uuid("id")
      .default(sql`uuidv7()`)
      .primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    /** El comentario al que responde, que nunca es a su vez una respuesta. */
    parentId: uuid("parent_id"),
    /** Lo escribió una regla: no lo firma nadie (PRD DP-26). */
    automated: boolean("automated").default(false).notNull(),
    /** Nulo si la cuenta ya no existe. */
    authorId: uuid("author_id").references(() => user.id, { onDelete: "set null" }),
    bodyMd: text("body_md").notNull(),
    editedAt: instant("edited_at"),
    /** Borrado pero con respuestas: queda su hueco, sin texto, para que no se vayan con él. */
    deletedAt: instant("deleted_at"),
    createdAt: instant("created_at").defaultNow().notNull(),
    searchVector: searchVector(),
  },
  (table) => [
    unique("comments_id_task_unique").on(table.id, table.taskId),
    // La respuesta es de la misma tarea que su comentario.
    foreignKey({
      name: "comments_parent_same_task_fk",
      columns: [table.parentId, table.taskId],
      foreignColumns: [table.id, table.taskId],
    }).onDelete("cascade"),
    index("comments_task_parent_idx").on(table.taskId, table.parentId, table.id),
    index("comments_parent_idx").on(table.parentId),
    index("comments_author_idx").on(table.authorId),
    index("comments_search_idx").using("gin", table.searchVector),
    check("comments_automated_unsigned", sql`NOT ${table.automated} OR ${table.authorId} IS NULL`),
    check("comments_not_own_parent", sql`${table.parentId} <> ${table.id}`),
    check(
      "comments_body_unless_deleted",
      sql`(${table.deletedAt} IS NULL) = (${table.bodyMd} <> '')`,
    ),
  ],
);

export const mentions = pgTable(
  "mentions",
  {
    commentId: uuid("comment_id")
      .notNull()
      .references(() => comments.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Como se escribió: si la cuenta cambia de handle, el texto sigue diciendo este. */
    handle: text("handle").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.commentId, table.userId] }),
    index("mentions_user_idx").on(table.userId),
  ],
);

export const taskWatchers = pgTable(
  "task_watchers",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.userId] }),
    index("task_watchers_user_idx").on(table.userId),
  ],
);
