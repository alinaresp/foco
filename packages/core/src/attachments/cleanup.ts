// Limpieza de adjuntos, en el worker cada hora (TRD D41, D104). Un archivo se va, como pronto, un día
// después de dejar de tener fila: así la copia de la base y la de los archivos, que no son del mismo
// instante, siguen casando. Solo toca lo que hay en `Storage`, que no sale de su directorio.
import { and, asc, eq, inArray, lt, notInArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { attachmentRemovals, attachments } from "../db/schema/attachments";
import { expireAttachments } from "../usecases/attachments/expire";
import type { Storage } from "./storage";

export const KEEP_HOURS = 24;
const BATCH = 500;
/** Con tantos fallos no es un archivo: es el disco. */
const MAX_FAILURES = 100;

export interface Cleanup {
  /** Subidos y sin publicar. */
  expired: number;
  /** Archivos cuya fila se borró. */
  removed: number;
  /** Archivos que nadie apuntó: una subida que se cortó al final o una copia restaurada. */
  orphans: number;
}

/** Un archivo que no se puede borrar no detiene a los demás; se intenta otra vez en la siguiente pasada. */
class Failures {
  readonly keys = new Set<string>();
  readonly #errors: unknown[] = [];

  /** ¿Se ha podido? */
  async attempt(key: string, work: () => Promise<unknown>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (error) {
      this.keys.add(key);
      this.#errors.push(error);
      if (this.#errors.length >= MAX_FAILURES) this.throwIfAny();
      return false;
    }
  }

  throwIfAny(): void {
    const { length } = this.#errors;
    if (length > 0) throw new AggregateError(this.#errors, `${length} archivos sin borrar`);
  }
}

/** Los archivos cuya fila se borró hace más de un día. Primero el archivo: si algo falla en medio, la
 * siguiente pasada lo repite y borrar dos veces no es un error. */
async function removeGone(
  db: Db,
  storage: Storage,
  batch: number,
  failures: Failures,
): Promise<number> {
  for (let total = 0; ;) {
    const due = await db
      .select({ key: attachmentRemovals.storageKey })
      .from(attachmentRemovals)
      .where(
        and(
          lt(attachmentRemovals.removedAt, sql`now() - make_interval(hours => ${KEEP_HOURS})`),
          notInArray(attachmentRemovals.storageKey, [...failures.keys]),
        ),
      )
      .orderBy(asc(attachmentRemovals.removedAt))
      .limit(batch);
    for (const { key } of due) {
      if (!(await failures.attempt(key, () => storage.delete(key)))) continue;
      await db.delete(attachmentRemovals).where(eq(attachmentRemovals.storageKey, key));
      total += 1;
    }
    if (due.length < batch) return total;
  }
}

async function removeOrphans(
  db: Db,
  storage: Storage,
  batch: number,
  before: Temporal.Instant,
  failures: Failures,
): Promise<number> {
  let total = 0;
  await failures.attempt("", async () => {
    total += await storage.deletePartials(before);
  });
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
      await failures.attempt(key, async () => {
        const file = await storage.stat(key);
        if (file === null || Temporal.Instant.compare(file.modifiedAt, before) >= 0) return;
        await storage.delete(key);
        total += 1;
      });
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

/** Falla al final si algún archivo no se ha podido borrar, con lo demás ya hecho. */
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
  const failures = new Failures();
  const removed = await removeGone(db, storage, batch, failures);
  const before = now.subtract({ hours: KEEP_HOURS });
  const orphans = await removeOrphans(db, storage, batch, before, failures);
  failures.throwIfAny();
  return { expired, removed, orphans };
}
