// A quién alcanza por un grant de tarea un cambio en la papelera (TRD §8): a quien tiene esa tarea, su
// padre o una de sus subtareas, que se van y vuelven con ella. En vivo y al reconectar, la misma regla.
import { and, eq, or, type SQL, sql } from "drizzle-orm";
import { grants } from "../db/schema/grants";

/** Los grants de tarea que alcanzan ese cambio. `parentId`, el que lleva el evento de una eliminada, que
 * ya no tiene fila. */
export const grantsHearingTrash = (event: { taskId: SQL; workspaceId: SQL; parentId: SQL }) =>
  and(
    eq(grants.workspaceId, event.workspaceId),
    eq(grants.resourceType, "task"),
    or(
      eq(grants.resourceId, event.taskId),
      sql`${grants.resourceId}::text = ${event.parentId}`,
      sql`EXISTS (SELECT 1 FROM tasks near
        WHERE (near.id = ${event.taskId} AND near.parent_id = ${grants.resourceId})
          OR (near.parent_id = ${event.taskId} AND near.id = ${grants.resourceId}))`,
    ),
  );
