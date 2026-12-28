// Los números de los campos personalizados tal como se escriben y se leen: con coma decimal. «1.000»
// no se adivina: en español son mil y en otros sitios uno, y guardar el que no es pasaría inadvertido.
// Con cien decimales, el máximo de `Intl`, y los mismos al leerlo: uno muy pequeño no se queda en cero.
const SHOWN = new Intl.NumberFormat("es", { maximumFractionDigits: 100 });
const TYPED = new Intl.NumberFormat("es", { maximumFractionDigits: 100, useGrouping: false });

export const shownNumber = (value: number): string => SHOWN.format(value);
/** Lo mismo, listo para editarse. */
export const typedNumber = (value: number): string => TYPED.format(value).replace("−", "-");

const DAY = new Intl.DateTimeFormat("es", { dateStyle: "medium", timeZone: "UTC" });
/** Un día `AAAA-MM-DD`, con su año: aquí puede ser cualquiera. En UTC solo para formatear (D25). */
export const shownDay = (day: string): string => DAY.format(Date.parse(`${day}T00:00:00Z`));

/** `null` si no es un número que se entienda de una sola manera. */
export function parseNumber(typed: string): number | null {
  const text = typed.trim();
  if (!/^-?\d+(?:[.,]\d{1,100})?$/.test(text) || /\.\d{3}$/.test(text)) return null;
  const value = Number(text.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}
