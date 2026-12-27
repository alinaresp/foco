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

/** De qué palabra del texto habla la consulta si solo comparten la raíz («trabajar», «trabajando»): la
 * que más letras del principio comparte con una de las suyas, y no menos de cuatro, salvo que sea
 * una corta entera («soles», «sol»). */
function related(folded: readonly string[], words: readonly string[][]): number {
  let best = -1;
  let most = 3;
  for (const [start] of folded.entries()) {
    if (start > 0 && WORD.test(folded[start - 1]!)) continue;
    for (const word of words) {
      let same = 0;
      while (same < word.length && folded[start + same] === word[same]) same += 1;
      const whole = same === 3 && best === -1 && !WORD.test(folded[start + same] ?? "");
      if (same > most || whole) [best, most] = [start, same];
    }
  }
  return best;
}

export function excerptOf(body: string, query: string): string {
  const chars = [...body.normalize("NFC").replace(/\s+/g, " ").trim()];
  if (chars.length <= LENGTH) return chars.join("");
  // Uno a uno, para que cada posición sea la misma en los dos.
  const folded = chars.map((char) => [...fold(char)][0] ?? char);
  const words = (fold(query).match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => [...word]);
  const exact = folded.findIndex(
    (_, start) =>
      (start === 0 || !WORD.test(folded[start - 1]!)) &&
      words.some((word) => word.every((char, n) => folded[start + n] === char)),
  );
  const at = exact === -1 ? related(folded, words) : exact;
  const start = Math.max(0, Math.min(at - BEFORE, chars.length - LENGTH));
  const end = Math.min(chars.length, start + LENGTH);
  const cut = chars.slice(start, end).join("").trim();
  return `${start > 0 ? "…" : ""}${cut}${end < chars.length ? "…" : ""}`;
}
