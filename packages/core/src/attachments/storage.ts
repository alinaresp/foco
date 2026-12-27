// Dónde están los archivos adjuntos (TRD §12). La clave es un UUID que pone `core`; aun así, cada
// operación la comprueba: una manipulada nunca sale del directorio (attachments.path-outside-dir).
import { constants } from "node:fs";
import {
  type FileHandle,
  link,
  lstat,
  mkdir,
  open,
  opendir,
  statfs,
  unlink,
} from "node:fs/promises";
import { resolve, sep } from "node:path";
import { uuidOrNull } from "../schemas/id";

export interface StoredFile {
  size: number;
  modifiedAt: Temporal.Instant;
}

export interface Storage {
  /** Guarda lo que llega; si falla a mitad, no queda nada con esa clave. Nunca sustituye otro archivo. */
  put(key: string, source: AsyncIterable<Uint8Array>): Promise<void>;
  /** `null` si no existe. */
  getStream(key: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null>;
  stat(key: string): Promise<StoredFile | null>;
  /** Sin error si ya no estaba. */
  delete(key: string): Promise<void>;
  /** Borra las subidas que se quedaron a medias y no se tocan desde antes de `before`; cuántas. Falla
   * al final si alguna no se ha podido, con las demás ya borradas. */
  deletePartials(before: Temporal.Instant): Promise<number>;
  /** Las claves de todo lo guardado. */
  list(): AsyncIterable<string>;
  /** Lo que queda libre donde se guardan. */
  freeBytes(): Promise<number>;
}

const CHUNK = 256 * 1024;
const PARTIAL = ".part";
const instant = (ms: number) => Temporal.Instant.fromEpochMilliseconds(Math.trunc(ms));
const isMissing = (error: unknown) => (error as { code?: unknown } | null)?.code === "ENOENT";

async function unlinkIfThere(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

/** Escribe todo: una escritura puede quedarse corta. */
async function writeAll(file: FileHandle, chunk: Uint8Array): Promise<void> {
  for (let done = 0; done < chunk.byteLength;) {
    done += (await file.write(chunk, done, chunk.byteLength - done)).bytesWritten;
  }
}

/** Sobre un directorio del servidor (`ATTACHMENTS_DIR`), en llano: un archivo por clave. Mientras se
 * escribe se llama `<clave>.part`. */
export function createLocalStorage(directory: string): Storage {
  const root = resolve(directory);
  const pathOf = (key: string): string => {
    const path = resolve(root, key);
    if (uuidOrNull(key) !== key || !path.startsWith(root.endsWith(sep) ? root : root + sep)) {
      throw new Error("clave de adjunto no válida");
    }
    return path;
  };
  // Un enlace simbólico dentro del directorio tampoco lleva fuera.
  const openToRead = async (key: string) => {
    try {
      return await open(pathOf(key), constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  };

  /** Los archivos del directorio, sin entrar en otros ni seguir enlaces. */
  async function* names() {
    let entries;
    try {
      entries = await opendir(root);
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
    for await (const entry of entries) if (entry.isFile()) yield entry.name;
  }

  return {
    async put(key, source) {
      const path = pathOf(key);
      const part = path + PARTIAL;
      await mkdir(root, { recursive: true });
      const file = await open(part, "wx", 0o600);
      try {
        try {
          for await (const chunk of source) await writeAll(file, chunk);
          // En disco antes de que su fila se confirme (TRD D41).
          await file.sync();
        } finally {
          await file.close();
        }
        // Un enlace y no un cambio de nombre: falla si ya hay uno con esa clave, en vez de sustituirlo.
        await link(part, path);
      } finally {
        await unlinkIfThere(part);
      }
      try {
        const names = await open(root, constants.O_RDONLY);
        await names.sync().finally(() => names.close());
      } catch (error) {
        await unlinkIfThere(path);
        throw error;
      }
    },

    async getStream(key) {
      const file = await openToRead(key);
      if (file === null) return null;
      const { size } = await file.stat().finally(() => file.close());
      // Se abre para cada trozo: si quien descarga se va a medias, no queda ningún archivo abierto. El
      // contenido de una clave no cambia nunca.
      let at = 0;
      const stream = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            if (at >= size) return controller.close();
            const part = await openToRead(key);
            if (part === null) throw new Error("el adjunto se borró durante la descarga");
            try {
              const chunk = new Uint8Array(Math.min(CHUNK, size - at));
              const { bytesRead } = await part.read(chunk, 0, chunk.byteLength, at);
              if (bytesRead === 0) throw new Error("el adjunto está incompleto");
              at += bytesRead;
              controller.enqueue(chunk.subarray(0, bytesRead));
            } finally {
              await part.close();
            }
          },
        },
        { highWaterMark: 0 },
      );
      return { stream, size };
    },

    async stat(key) {
      const file = await openToRead(key);
      if (file === null) return null;
      try {
        const { size, mtimeMs } = await file.stat();
        return { size, modifiedAt: instant(mtimeMs) };
      } finally {
        await file.close();
      }
    },

    delete: async (key) => unlinkIfThere(pathOf(key)),

    async deletePartials(before) {
      let total = 0;
      const errors: unknown[] = [];
      for await (const name of names()) {
        const key = name.slice(0, -PARTIAL.length);
        if (!name.endsWith(PARTIAL) || uuidOrNull(key) !== key) continue;
        const path = pathOf(key) + PARTIAL;
        try {
          if ((await lstat(path)).mtimeMs >= before.epochMilliseconds) continue;
          await unlinkIfThere(path);
          total += 1;
        } catch (error) {
          // Si ya no está, terminó de subirse entretanto.
          if (!isMissing(error) && errors.length < 20) errors.push(error);
        }
      }
      if (errors.length > 0) throw new AggregateError(errors, "subidas a medias sin borrar");
      return total;
    },

    async *list() {
      for await (const name of names()) if (uuidOrNull(name) === name) yield name;
    },

    async freeBytes() {
      await mkdir(root, { recursive: true });
      const { bavail, bsize } = await statfs(root);
      return bavail * bsize;
    },
  };
}
