// Adjuntos de prueba: un almacenamiento en una carpeta propia, cuerpos de subida y filas directas.
import { eq } from "drizzle-orm";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalStorage } from "../src/attachments/storage";
import type { Db } from "../src/db/client";
import { attachments } from "../src/db/schema/attachments";

export const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

export async function tempStorage() {
  const dir = await mkdtemp(join(tmpdir(), "foco-adjuntos-"));
  return {
    dir,
    storage: createLocalStorage(join(dir, "archivos")),
    /** Todo lo que hay, también lo que quedara a medias. */
    files: async () => (await readdir(join(dir, "archivos")).catch(() => [])).toSorted(),
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}

export async function* bytes(...chunks: (Uint8Array | string)[]) {
  for (const chunk of chunks) {
    yield typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
  }
}

/** Una fila sin pasar por la subida. */
export async function addAttachment(
  db: Db,
  input: {
    workspaceId: string;
    taskId: string;
    uploadedBy: string;
    commentId?: string;
    sizeBytes?: number;
  },
): Promise<{ id: string; storageKey: string }> {
  const [row] = await db
    .insert(attachments)
    .values({
      sizeBytes: 10,
      ...input,
      storageKey: crypto.randomUUID(),
      name: "plano.png",
      contentType: "image/png",
    })
    .returning({ id: attachments.id, storageKey: attachments.storageKey });
  return row!;
}

/** Lo que hace publicar su comentario. */
export async function publishAttachment(db: Db, id: string, commentId: string): Promise<void> {
  await db.update(attachments).set({ commentId }).where(eq(attachments.id, id));
}
