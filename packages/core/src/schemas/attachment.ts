// Límites y nombre de un adjunto (TRD §12): los comparten la subida y la web.
import { hasControlOrDirection } from "./text";

export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
/** Con el nombre del archivo que se sube, codificado con `encodeURIComponent`: en la dirección quedaría
 * en los registros del proxy. */
export const FILE_NAME_HEADER = "x-foco-file-name";
/** En un comentario. */
export const MAX_ATTACHMENTS = 10;
const NAME_MAX = 200;
const EXTENSION_MAX = 20;

/** Lo único que se enseña en línea: mapas de bits, que no ejecutan nada. SVG no lo es. */
export const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
]);

/** El nombre con el que se muestra y se descarga: sin carpetas ni caracteres que lo falseen, y con su
 * extensión si hay que cortarlo. `null` si no queda nada. */
export function attachmentName(raw: string): string | null {
  const last = raw.toWellFormed().split(/[/\\]/).at(-1)!;
  const clean = [...last.normalize("NFC")]
    .filter((c) => !hasControlOrDirection(c))
    .join("")
    .trim();
  if (/^\.*$/.test(clean)) return null;
  const chars = [...clean];
  if (chars.length <= NAME_MAX) return clean;
  const dot = chars.lastIndexOf(".");
  const extension = dot > 0 && chars.length - dot <= EXTENSION_MAX ? chars.slice(dot) : [];
  return [...chars.slice(0, NAME_MAX - extension.length), ...extension].join("");
}
