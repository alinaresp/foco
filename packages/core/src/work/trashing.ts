// La marca de un envío a la papelera (época con microsegundos): deshacerlo o eliminar para siempre vale
// para el que se vio, no para otro posterior de la misma tarea.
import { eq, sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { tasks } from "../db/schema/work";
import { Conflict } from "../errors";

/** Quien llama ya tiene la tarea bloqueada. */
export async function requireSameTrashing(tx: Tx, taskId: string, mark: string): Promise<void> {
  const [now] = await tx
    .select({ mark: sql<string>`extract(epoch FROM ${tasks.deletedAt})::text` })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  if (now?.mark !== mark) throw new Conflict("trashed_again");
}
