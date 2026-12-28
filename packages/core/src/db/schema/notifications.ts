// Avisos de cada cuenta (TRD §5, D107) y cuáles quiere también por email. Un aviso no copia nada de su
// recurso: apunta a él y al evento que lo causó, y lo que se enseña se lee con los permisos de hoy.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { COMMENT_KINDS, NOTIFICATION_KINDS, PROJECT_KINDS } from "../../notifications/values";
import { organization, user } from "./auth";
import { comments } from "./comments";
import { events } from "./events";
import { projects, tasks } from "./work";

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });
const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id")
      .default(sql`uuidv7()`)
      .primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Dice quién actuó, cuándo y a qué columna pasó la tarea. */
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    kind: text("kind").$type<(typeof NOTIFICATION_KINDS)[number]>().notNull(),
    /** Solo los de `PROJECT_KINDS`; los demás son de una tarea. */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    commentId: uuid("comment_id"),
    readAt: instant("read_at"),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    // Un job repetido no avisa dos veces.
    unique("notifications_event_user_unique").on(table.eventId, table.userId),
    foreignKey({
      name: "notifications_comment_same_task_fk",
      columns: [table.commentId, table.taskId],
      foreignColumns: [comments.id, comments.taskId],
    }).onDelete("cascade"),
    index("notifications_user_idx").on(table.userId, table.id),
    index("notifications_unread_idx")
      .on(table.userId)
      .where(sql`${table.readAt} IS NULL`),
    index("notifications_workspace_idx").on(table.workspaceId),
    index("notifications_project_idx").on(table.projectId),
    index("notifications_task_idx").on(table.taskId),
    index("notifications_comment_idx").on(table.commentId),
    check("notifications_kind_valid", sql`${table.kind} IN (${inList(NOTIFICATION_KINDS)})`),
    check(
      "notifications_one_resource",
      sql`num_nonnulls(${table.projectId}, ${table.taskId}) = 1 AND (${table.projectId} IS NULL OR ${table.kind} IN (${inList(PROJECT_KINDS)}))`,
    ),
    check(
      "notifications_comment_by_kind",
      sql`(${table.commentId} IS NOT NULL) = (${table.kind} IN (${inList(COMMENT_KINDS)}))`,
    ),
  ],
);

/** Los emails de aviso que ya tienen su sitio en el cupo de quien los provoca (TRD D114). Sin FK al aviso:
 * borrar el comentario se lleva el aviso, no lo que ya se mandó. */
export const notificationEmails = pgTable(
  "notification_emails",
  {
    notificationId: uuid("notification_id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Quien lo provocó o, si fue el sistema, su workspace. Sin FK, como en `events`: puede dejar de existir. */
    actorId: uuid("actor_id").notNull(),
    reservedAt: instant("reserved_at").defaultNow().notNull(),
    /** Nulo mientras se intenta: entonces el sitio aún se puede devolver. */
    sentAt: instant("sent_at"),
  },
  (table) => [
    index("notification_emails_quota_idx").on(table.userId, table.actorId, table.reservedAt),
  ],
);

/** Lo que una cuenta cambió: sin fila, vale `EMAIL_BY_DEFAULT`. En la app se avisa siempre. */
export const notificationPrefs = pgTable(
  "notification_prefs",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").$type<(typeof NOTIFICATION_KINDS)[number]>().notNull(),
    email: boolean("email").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.kind] }),
    check("notification_prefs_kind_valid", sql`${table.kind} IN (${inList(NOTIFICATION_KINDS)})`),
  ],
);

/** De qué vencimientos se avisó ya a cada asignado (TRD D121): cada uno, una vez, aunque se cambie y se
 * vuelva al de antes. */
export const dueNotices = pgTable(
  "due_notices",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    dueTime: time("due_time"),
    /** El `task.due_soon` que lo lleva: repetir el job de otro no avisa ni lo borra. Sin FK, como en
     * `events`. */
    eventId: uuid("event_id"),
  },
  (table) => [
    unique("due_notices_once")
      .on(table.taskId, table.userId, table.dueDate, table.dueTime)
      .nullsNotDistinct(),
    index("due_notices_event_idx").on(table.eventId),
    index("due_notices_user_idx").on(table.userId),
  ],
);
