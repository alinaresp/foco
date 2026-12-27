// Las acciones de la paleta (FLUJO §20) que encajan con lo escrito: cada palabra, sin mirar mayúsculas
// ni acentos, en cualquier orden.
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export function matching<T extends { label: string }>(actions: readonly T[], text: string): T[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  return actions.filter(({ label }) => {
    const name = plain(label);
    return words.every((word) => name.includes(word));
  });
}
