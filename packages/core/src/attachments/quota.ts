// Cuota de adjuntos de un workspace (TRD §12, D104): cuenta lo que ocupa en disco, también lo borrado
// cuyo archivo aún se conserva; si no, subir y borrar sin parar llenaría el servidor.
import { eq, sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { attachmentRemovals, attachments } from "../db/schema/attachments";
import { Conflict } from "../errors";

/** Lo que queda, sin contar lo que se añade. */
export async function ensureWithinQuota(
  tx: Tx,
  input: { workspaceId: string; quotaBytes: number; addedBytes: number },
): Promise<{ freeBytes: number }> {
  const { workspaceId, quotaBytes, addedBytes } = input;
  const sizes = (table: typeof attachments | typeof attachmentRemovals) =>
    tx.select({ bytes: table.sizeBytes }).from(table).where(eq(table.workspaceId, workspaceId));
  // En una sola sentencia: entre dos, uno que se borra a la vez contaría dos veces.
  const kept = sizes(attachments).unionAll(sizes(attachmentRemovals)).as("kept");
  const [used] = await tx
    .select({ bytes: sql<number>`coalesce(sum(${kept.bytes}), 0)::float8` })
    .from(kept);
  const freeBytes = quotaBytes - used!.bytes;
  if (addedBytes > freeBytes) throw new Conflict("attachments_quota");
  return { freeBytes };
}

/** Dos subidas a la vez no caben las dos en el último hueco (attachments.quota-exceeded). Se toma el
 * último, tras los bloqueos de la tarea: nadie espera otro con él. */
export async function lockQuota(tx: Tx, workspaceId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`foco.attachments:${workspaceId}`}))`,
  );
}
