// Limpieza de adjuntos, en el worker cada hora (TRD D41, D104). Un archivo se va, como pronto, un día
// después de dejar de tener fila: así la copia de la base y la de los archivos, que no son del mismo
// instante, siguen casando. Solo toca lo que hay en `Storage`, que no sale de su directorio.
import { asc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { attachmentRemovals, attachments } from "../db/schema/attachments";
import { expireAttachments } from "../usecases/attachments/expire";
import type { Storage } from "./storage";

export const KEEP_HOURS = 24;
const BATCH = 500;

export interface Cleanup {
  /** Subidos y sin publicar. */
  expired: number;
  /** Archivos cuya fila se borró. */
  removed: number;
  /** Archivos que nadie apuntó: una subida que se cortó al final o una copia restaurada. */
  orphans: number;
}

/** Los archivos cuya fila se borró hace más de un día. Primero el archivo: si algo falla en medio, la
 * siguiente pasada lo repite y borrar dos veces no es un error. */
async function removeGone(db: Db, storage: Storage, batch: number): Promise<number> {
  for (let total = 0; ;) {
    const due = await db
      .select({ key: attachmentRemovals.storageKey })
      .from(attachmentRemovals)
      .where(lt(attachmentRemovals.removedAt, sql`now() - make_interval(hours => ${KEEP_HOURS})`))
      .orderBy(asc(attachmentRemovals.removedAt))
      .limit(batch);
    for (const { key } of due) {
      await storage.delete(key);
      await db.delete(attachmentRemovals).where(eq(attachmentRemovals.storageKey, key));
    }
    total += due.length;
    if (due.length < batch) return total;
  }
}

async function removeOrphans(
  db: Db,
  storage: Storage,
  batch: number,
  before: Temporal.Instant,
): Promise<number> {
  let total = await storage.deletePartials(before);
  const check = async (keys: string[]) => {
    if (keys.length === 0) return;
    const known = await db
      .select({ key: attachments.storageKey })
      .from(attachments)
      .where(inArray(attachments.storageKey, keys))
      .unionAll(
        db
          .select({ key: attachmentRemovals.storageKey })
          .from(attachmentRemovals)
          .where(inArray(attachmentRemovals.storageKey, keys)),
      );
    const kept = new Set(known.map(({ key }) => key));
    for (const key of keys) {
      if (kept.has(key)) continue;
      // Uno reciente puede ser de una subida que está a punto de apuntarse.
      const file = await storage.stat(key);
      if (file === null || Temporal.Instant.compare(file.modifiedAt, before) >= 0) continue;
      await storage.delete(key);
      total += 1;
    }
  };
  let keys: string[] = [];
  for await (const key of storage.list()) {
    keys.push(key);
    if (keys.length < batch) continue;
    await check(keys);
    keys = [];
  }
  await check(keys);
  return total;
}

export async function cleanAttachments(
  db: Db,
  storage: Storage,
  options: { batch?: number; now?: Temporal.Instant } = {},
): Promise<Cleanup> {
  const { batch = BATCH, now = Temporal.Now.instant() } = options;
  let expired = 0;
  for (let n = batch; n === batch;) {
    n = await expireAttachments(db, { olderThanHours: KEEP_HOURS, batch });
    expired += n;
  }
  const removed = await removeGone(db, storage, batch);
  const before = now.subtract({ hours: KEEP_HOURS });
  return { expired, removed, orphans: await removeOrphans(db, storage, batch, before) };
}
