// El trozo de un comentario donde está lo que se buscó, en una línea.
const BEFORE = 40;
const LENGTH = 160;

/** Sin tildes ni mayúsculas, como los compara la búsqueda. */
const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const WORD = /[\p{L}\p{N}]/u;

export function excerptOf(body: string, query: string): string {
  const chars = [...body.normalize("NFC").replace(/\s+/g, " ").trim()];
  if (chars.length <= LENGTH) return chars.join("");
  // Uno a uno, para que cada posición sea la misma en los dos.
  const folded = chars.map((char) => [...fold(char)][0] ?? char);
  const words = (fold(query).match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => [...word]);
  const at = folded.findIndex(
    (_, start) =>
      (start === 0 || !WORD.test(folded[start - 1]!)) &&
      words.some((word) => word.every((char, n) => folded[start + n] === char)),
  );
  const start = Math.max(0, Math.min(at - BEFORE, chars.length - LENGTH));
  const end = Math.min(chars.length, start + LENGTH);
  const cut = chars.slice(start, end).join("").trim();
  return `${start > 0 ? "…" : ""}${cut}${end < chars.length ? "…" : ""}`;
}
