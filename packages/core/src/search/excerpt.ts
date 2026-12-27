// El trozo de un comentario donde está lo que se buscó, en una línea.
const BEFORE = 40;
const LENGTH = 160;
/** Cuántas palabras distintas de un comentario se miran: con el principio buscado, sobran. */
const MOST_NEAR = 100;

/** Sin tildes ni mayúsculas, como los compara la búsqueda. */
const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const WORD = /[\p{L}\p{N}]/u;
const WORDS = /[\p{L}\p{N}]+/gu;

const oneLine = (body: string) => body.normalize("NFC").replace(/\s+/g, " ").trim();

/** Dónde empieza la primera palabra del texto que empieza por una de las buscadas, y el texto. */
function exactly(body: string, query: string) {
  const chars = [...oneLine(body)];
  // Uno a uno, para que cada posición sea la misma en los dos.
  const folded = chars.map((char) => [...fold(char)][0] ?? char);
  const words = (fold(query).match(WORDS) ?? []).map((word) => [...word]);
  const at = folded.findIndex(
    (_, start) =>
      (start === 0 || !WORD.test(folded[start - 1]!)) &&
      words.some((word) => word.every((char, n) => folded[start + n] === char)),
  );
  return { chars, at };
}

/** Las palabras del texto que podrían tener la raíz de una de las buscadas, si ninguna está tal cual: las
 * que empiezan por sus dos primeras letras, antes las que más comparten. Cuáles la tienen lo sabe la
 * base. */
export function wordsNear(body: string, query: string): string[] {
  const { chars, at } = exactly(body, query);
  if (at !== -1 || chars.length <= LENGTH) return [];
  const wanted = fold(query).match(WORDS) ?? [];
  const sharedWith = (word: string, other: string) => {
    let same = 0;
    while (same < other.length && word[same] === other[same]) same += 1;
    return same;
  };
  return [...new Set(oneLine(body).match(WORDS))]
    .map((word) => {
      const folded = fold(word);
      return { word, same: Math.max(0, ...wanted.map((other) => sharedWith(folded, other))) };
    })
    .filter(({ same }) => same >= 2)
    .toSorted((a, b) => b.same - a.same)
    .slice(0, MOST_NEAR)
    .map(({ word }) => word);
}

/** `related`: de las de `wordsNear`, las que la base encuentra con esa consulta. */
export function excerptOf(body: string, query: string, related: ReadonlySet<string>): string {
  const { chars, at: exact } = exactly(body, query);
  if (chars.length <= LENGTH) return chars.join("");
  let at = exact;
  if (at === -1) {
    const line = chars.join("");
    const found = [...line.matchAll(WORDS)].find(([word]) => related.has(word));
    at = found === undefined ? -1 : [...line.slice(0, found.index)].length;
  }
  const start = Math.max(0, Math.min(at - BEFORE, chars.length - LENGTH));
  const end = Math.min(chars.length, start + LENGTH);
  const cut = chars.slice(start, end).join("").trim();
  return `${start > 0 ? "…" : ""}${cut}${end < chars.length ? "…" : ""}`;
}
