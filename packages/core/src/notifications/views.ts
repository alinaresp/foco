// Lo que dice un aviso, leído ahora y con los permisos de ahora (TRD D107): los de un recurso que ya no
// se puede leer, que está en la papelera o cuyo comentario se borró no salen, ni cuentan. La regla de
// acceso es la de lectura de `can()` en una consulta, como en las listas de tareas (TRD D49).
import { and, desc, eq, inArray, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import { signedBy } from "../activity/signed-by";
import type { ActorClient } from "../events/catalog";
import type { Tx } from "../db/client";
import { member, organization, user } from "../db/schema/auth";
import { comments } from "../db/schema/comments";
import { events } from "../db/schema/events";
import { grants } from "../db/schema/grants";
import { notifications } from "../db/schema/notifications";
import { boards, columns, projects, tasks } from "../db/schema/work";
import { guestGrantReaches } from "../work/tasks";
import type { NotificationKind } from "./values";

export interface NotificationView {
  notificationId: string;
  kind: NotificationKind;
  /** Quién lo hizo; `null` si la cuenta ya no existe o si lo hizo el sistema o una regla: lo dice
   * `client`. */
  actorName: string | null;
  client: ActorClient;
  resource:
    | { type: "task"; key: string; title: string }
    | { type: "project"; name: string; slug: string; workspaceSlug: string };
  /** A qué columna pasó, en `task_moved`; `null` si ya no está en el tablero de la tarea, o si quien mira
   * no abre ese tablero y la tarea ya no sigue en ella. */
  columnName: string | null;
  read: boolean;
  createdAt: string;
}

/** Los de `userId` que cumplen `where`, los últimos primero. */
export async function notificationViews(
  tx: Tx,
  userId: string,
  options: { where?: SQL | undefined; limit: number },
): Promise<NotificationView[]> {
  const projectGrant = sql`EXISTS (SELECT 1 FROM ${grants} WHERE ${grants.userId} = ${userId}
    AND ${grants.workspaceId} = ${projects.workspaceId}
    AND ${grants.resourceType} = 'project' AND ${grants.resourceId} = ${projects.id})`;
  const opensBoard = sql`EXISTS (SELECT 1 FROM ${grants} WHERE ${grants.userId} = ${userId}
    AND ${grants.workspaceId} = ${boards.workspaceId}
    AND ${grants.resourceType} = 'project' AND ${grants.resourceId} = ${boards.projectId})`;
  const rows = await tx
    .select({
      notificationId: notifications.id,
      kind: notifications.kind,
      actorName: user.name,
      client: sql<ActorClient>`${events.actorClient}`,
      key: sql<string>`${organization.key} || '-' || ${tasks.number}`,
      title: tasks.title,
      projectName: projects.name,
      projectSlug: projects.slug,
      workspaceSlug: organization.slug,
      columnName: columns.name,
      read: sql<boolean>`${notifications.readAt} IS NOT NULL`,
      createdAt: sql<string>`to_char(${notifications.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
    })
    .from(notifications)
    .innerJoin(events, eq(events.id, notifications.eventId))
    .innerJoin(organization, eq(organization.id, notifications.workspaceId))
    .innerJoin(
      member,
      and(
        eq(member.organizationId, notifications.workspaceId),
        eq(member.userId, notifications.userId),
      ),
    )
    .leftJoin(user, signedBy)
    .leftJoin(tasks, eq(tasks.id, notifications.taskId))
    .leftJoin(boards, eq(boards.id, tasks.boardId))
    .leftJoin(projects, eq(projects.id, notifications.projectId))
    .leftJoin(comments, eq(comments.id, notifications.commentId))
    .leftJoin(
      columns,
      and(
        eq(notifications.kind, "task_moved"),
        eq(columns.boardId, tasks.boardId),
        sql`${columns.id}::text = ${events.payload}->>'toColumnId'`,
        or(ne(member.role, "guest"), eq(columns.id, tasks.columnId), opensBoard),
      ),
    )
    .where(
      and(
        eq(notifications.userId, userId),
        isNull(tasks.deletedAt),
        isNull(comments.deletedAt),
        or(ne(member.role, "guest"), guestGrantReaches(userId), projectGrant),
        // Las reglas solo las ve quien las gestiona, también si dejó de hacerlo después.
        or(ne(notifications.kind, "automation_paused"), inArray(member.role, ["owner", "admin"])),
        options.where,
      ),
    )
    .orderBy(desc(notifications.id))
    .limit(options.limit);
  return rows.map((row) => ({
    notificationId: row.notificationId,
    kind: row.kind,
    actorName: row.actorName,
    client: row.client,
    resource:
      row.title === null
        ? {
            type: "project",
            name: row.projectName!,
            slug: row.projectSlug!,
            workspaceSlug: row.workspaceSlug,
          }
        : { type: "task", key: row.key, title: row.title },
    columnName: row.columnName,
    read: row.read,
    createdAt: row.createdAt,
  }));
}
