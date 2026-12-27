// Subida de un adjunto (TRD §12): se recibe por partes, sin tenerlo entero en memoria, y se corta al
// pasar del límite. El orden es el de TRD D41: primero el archivo, después su fila. Si la fila no se
// guarda, el archivo se borra; si no se sabe (se cayó la base al confirmar), se queda y, si nadie lo
// apuntó, lo retira la limpieza de huérfanos.
import { fileTypeFromBuffer } from "file-type";
import type { Actor } from "../auth/can";
import type { Db } from "../db/client";
import { Conflict, Forbidden, Invalid, NotFound } from "../errors";
import { ATTACHMENT_MAX_BYTES, attachmentName } from "../schemas/attachment";
import { checkUpload } from "../usecases/attachments/check";
import { createAttachment } from "../usecases/attachments/create";
import type { Storage } from "./storage";

/** Los primeros bytes que mira `file-type`. */
const HEAD_BYTES = 4_100;
export const UNKNOWN_TYPE = "application/octet-stream";

/** El tipo por su contenido; lo que no se reconoce (texto, HTML, SVG…) es desconocido. */
async function detectType(head: Uint8Array): Promise<string> {
  try {
    return (await fileTypeFromBuffer(head))?.mime ?? UNKNOWN_TYPE;
  } catch {
    // Un archivo mal formado a propósito no impide guardarlo: se descarga como desconocido.
    return UNKNOWN_TYPE;
  }
}

export interface Upload {
  attachmentId: string;
  name: string;
  contentType: string;
  sizeBytes: number;
}

export async function uploadAttachment(
  deps: { db: Db; storage: Storage; quotaBytes: number },
  input: {
    actor: Actor;
    taskId: string;
    name: string;
    /** Lo que dice medir, si lo dice: sirve para rechazarlo antes, nunca para fiarse. */
    declaredBytes: number | null;
    body: AsyncIterable<Uint8Array>;
  },
): Promise<Upload> {
  const { db, storage, quotaBytes } = deps;
  const { actor, declaredBytes, body } = input;
  // Primero, si puede: quien no ve la tarea recibe lo mismo mande lo que mande.
  const { taskId, freeBytes } = await checkUpload(db, {
    actor,
    taskId: input.taskId,
    sizeBytes: Math.min(declaredBytes ?? 1, ATTACHMENT_MAX_BYTES),
    quotaBytes,
  });
  const name = attachmentName(input.name);
  if (name === null) throw new Invalid("attachment_name_invalid", ["name"]);
  const tooLarge = () => new Invalid("attachment_too_large", ["file"]);
  if ((declaredBytes ?? 0) > ATTACHMENT_MAX_BYTES) throw tooLarge();

  const storageKey = crypto.randomUUID();
  const head = new Uint8Array(HEAD_BYTES);
  let sizeBytes = 0;
  async function* measured() {
    for await (const chunk of body) {
      if (sizeBytes < HEAD_BYTES) head.set(chunk.subarray(0, HEAD_BYTES - sizeBytes), sizeBytes);
      sizeBytes += chunk.byteLength;
      if (sizeBytes > ATTACHMENT_MAX_BYTES) throw tooLarge();
      if (sizeBytes > freeBytes) throw new Conflict("attachments_quota");
      yield chunk;
    }
    if (sizeBytes === 0) throw new Invalid("attachment_empty", ["file"]);
  }
  await storage.put(storageKey, measured());
  const contentType = await detectType(head.subarray(0, sizeBytes));
  try {
    const file = { storageKey, name, contentType, sizeBytes };
    const { attachmentId } = await createAttachment(db, { actor, taskId, file, quotaBytes });
    return { attachmentId, name, contentType, sizeBytes };
  } catch (error) {
    const refused =
      error instanceof NotFound || error instanceof Forbidden || error instanceof Conflict;
    if (refused) await storage.delete(storageKey);
    throw error;
  }
}
