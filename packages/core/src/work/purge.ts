// Eliminar tareas para siempre (PRD §8.4, TRD D112): a mano o a los 30 días. Quien llama ya las tiene
// bloqueadas en la papelera. Se van con sus subtareas, comentarios y adjuntos (el archivo, un día
// después, D41); con los accesos y las invitaciones pendientes a ellas, que no tienen clave foránea. Los
// eventos y los minutos de foco se quedan (D12, D71).
import { and, eq, inArray, sql } from "drizzle-orm";
import { inUuids } from "../db/in-uuids";
import type { Tx } from "../db/client";
import { invitation } from "../db/schema/auth";
import { grants } from "../db/schema/grants";
import { tasks } from "../db/schema/work";
import type { EventActor, NewEvent } from "../events/emit";

export interface Purged {
  taskId: string;
  workspaceId: string;
  projectId: string;
  boardId: string;
  title: string;
  parentTaskId: string | null;
}
type PurgeEvent = NewEvent<"task.purged" | "grant.revoked" | "invitation.canceled">;

/** Las borra y devuelve sus eventos, primero el de cada una. */
export async function purgeTasks(
  tx: Tx,
  list: readonly Purged[],
  actor: EventActor,
): Promise<PurgeEvent[]> {
  const children = await tx
    .select({ id: tasks.id, parentId: tasks.parentId })
    .from(tasks)
    .where(
      inUuids(
        tasks.parentId,
        list.map(({ taskId }) => taskId),
      ),
    )
    .for("update");
  const ids = [...list.map(({ taskId }) => taskId), ...children.map(({ id }) => id)];
  const workspaceIds = [...new Set(list.map(({ workspaceId }) => workspaceId))];
  const revoked = await tx
    .delete(grants)
    .where(and(eq(grants.resourceType, "task"), inUuids(grants.resourceId, ids)))
    .returning({
      workspaceId: grants.workspaceId,
      userId: grants.userId,
      resourceId: grants.resourceId,
    });
  const canceled = await tx
    .update(invitation)
    .set({ status: "canceled" })
    .where(
      and(
        inArray(invitation.organizationId, workspaceIds),
        eq(invitation.status, "pending"),
        sql`${invitation.grant}->>'resourceType' = 'task'`,
        sql`lower(${invitation.grant}->>'resourceId') = ANY(${`{${ids.join(",")}}`}::text[])`,
      ),
    )
    .returning({ id: invitation.id, workspaceId: invitation.organizationId });
  await tx.delete(tasks).where(inUuids(tasks.id, ids));
  return [
    ...list.map(({ title, parentTaskId, ...place }) => ({
      type: "task.purged" as const,
      ...place,
      actor,
      payload: {
        title,
        parentId: parentTaskId,
        subtasks: children.filter(({ parentId }) => parentId === place.taskId).length,
      },
    })),
    ...revoked.map(({ workspaceId, userId, resourceId }) => ({
      type: "grant.revoked" as const,
      workspaceId,
      actor,
      payload: { userId, resourceType: "task" as const, resourceId },
    })),
    ...canceled.map(({ id, workspaceId }) => ({
      type: "invitation.canceled" as const,
      workspaceId,
      actor,
      payload: { invitationId: id },
    })),
  ];
}
