// Observadores de una tarea (CONTEXT, TRD D102): a mano o, solos, quien la crea, la comenta o es
// asignado. Observar no da acceso: a quién se avisa se decide con sus permisos de ese momento.
import type { Tx } from "../db/client";
import { taskWatchers } from "../db/schema/comments";

export async function watchTask(tx: Tx, taskId: string, userIds: readonly string[]): Promise<void> {
  if (userIds.length === 0) return;
  await tx
    .insert(taskWatchers)
    .values(userIds.map((userId) => ({ taskId, userId })))
    .onConflictDoNothing();
}
