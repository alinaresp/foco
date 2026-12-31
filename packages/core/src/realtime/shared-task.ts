// A quién alcanza por un grant de tarea un cambio en la papelera o un comentario borrado (TRD §8): a quien
// tiene esa tarea o su padre; y, si es la papelera, una de sus subtareas, que se van y vuelven con ella. En
// vivo y al reconectar, la misma regla.
import { and, eq, or, type SQL, sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { grants } from "../db/schema/grants";
import type { StoredEvent } from "../events/outbox";
import { changesSharedTask } from "./channels";

/** El padre que lleva el evento de una subtarea eliminada; `null` en los demás. */
export const purgedParent = (event: StoredEvent): string | null =>
  event.type === "task.purged" ? event.payload.parentId : null;

/** Los grants de tarea que alcanzan ese cambio. `parentId`, el que lleva el evento de una eliminada, que
 * ya no tiene fila; en uno de comentario es otro comentario, y no cuenta. */
export const grantsHearingTask = (event: {
  type: SQL;
  taskId: SQL;
  workspaceId: SQL;
  parentId: SQL;
}) =>
  and(
    eq(grants.workspaceId, event.workspaceId),
    eq(grants.resourceType, "task"),
    or(
      eq(grants.resourceId, event.taskId),
      sql`(${event.type} = 'task.purged' AND ${grants.resourceId}::text = ${event.parentId})`,
      sql`EXISTS (SELECT 1 FROM tasks near
        WHERE (near.id = ${event.taskId} AND near.parent_id = ${grants.resourceId})
          OR (near.parent_id = ${event.taskId} AND near.id = ${grants.resourceId}
            AND ${event.type} <> 'comment.deleted'))`,
    ),
  );

/** De estos eventos, los que hoy alcanzan a esa cuenta por un grant suyo. */
export async function heardSharedTask(
  tx: Tx,
  userId: string,
  events: readonly StoredEvent[],
): Promise<Set<string>> {
  const list = events.filter((event) => changesSharedTask(event) && event.taskId !== null);
  if (list.length === 0) return new Set();
  const array = (values: readonly (string | null)[]) =>
    sql`${`{${values.map((value) => value ?? "NULL").join(",")}}`}`;
  // node-postgres y PGlite devuelven `rows`; el tipo genérico de Drizzle no lo sabe.
  const found = (await tx.execute(sql`
    SELECT heard.id FROM unnest(
      ${array(list.map(({ id }) => id))}::uuid[], ${array(list.map(({ type }) => type))}::text[],
      ${array(list.map(({ taskId }) => taskId))}::uuid[],
      ${array(list.map(({ workspaceId }) => workspaceId))}::uuid[],
      ${array(list.map(purgedParent))}::uuid[]
    ) AS heard(id, type, task_id, workspace_id, parent_id)
    WHERE EXISTS (SELECT 1 FROM ${grants} WHERE ${grants.userId} = ${userId}
      AND ${grantsHearingTask({
        type: sql`heard.type`,
        taskId: sql`heard.task_id`,
        workspaceId: sql`heard.workspace_id`,
        parentId: sql`heard.parent_id::text`,
      })})`)) as unknown as { rows: { id: string }[] };
  return new Set(found.rows.map(({ id }) => id));
}
