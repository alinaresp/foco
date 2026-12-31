// Qué días se ven en el calendario. Son días `AAAA-MM-DD` sin zona (D25): se cuentan en UTC, así que el
// resultado no depende del navegador. "Hoy" lo dice el servidor.
export type Scale = "month" | "week";

export interface DayRange {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const plus = (day: string, days: number) => dayOf(at(day) + days * DAY_MS);
/** Un día como número, contando desde 1970, y al revés: para medir distancias. */
export const dayNumber = (day: string): number => at(day) / DAY_MS;
export const numberedDay = (number: number): string => dayOf(number * DAY_MS);
/** El lunes de su semana. */
const monday = (day: string) => plus(day, -((new Date(at(day)).getUTCDay() + 6) % 7));
/** El día 1 del mes que está a `months` del suyo. */
function firstOfMonth(day: string, months = 0): string {
  const date = new Date(at(day));
  return dayOf(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
}

/** Un día que existe, en años que caben en un calendario. */
export const isDay = (text: string): boolean =>
  /^(19[7-9]\d|20\d\d|21\d\d)-\d\d-\d\d$/.test(text) &&
  !Number.isNaN(at(text)) &&
  dayOf(at(text)) === text;

/** Lo que se pinta: la semana, o las seis que ocupa un mes con los días que asoman de los otros. */
export function visibleRange(scale: Scale, day: string): DayRange {
  const from = monday(scale === "month" ? firstOfMonth(day) : day);
  return { from, to: plus(from, scale === "month" ? 41 : 6) };
}

/** Solo lo suyo: la semana o el mes, sin los días que asoman. */
export function ownRange(scale: Scale, day: string): DayRange {
  return scale === "month"
    ? { from: firstOfMonth(day), to: plus(firstOfMonth(day, 1), -1) }
    : visibleRange(scale, day);
}

/** El mes o la semana de al lado. */
export const shiftDay = (scale: Scale, day: string, by: 1 | -1): string =>
  scale === "month" ? firstOfMonth(day, by) : plus(day, by * 7);

const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("es", { timeZone: "UTC", ...options });
const MONTH = format({ month: "long", year: "numeric" });
const SPAN = format({ day: "numeric", month: "short", year: "numeric" });
const LONG = format({ weekday: "long", day: "numeric", month: "long" });

/** «enero de 2026» o «5–11 ene 2026». */
export function rangeTitle(scale: Scale, day: string): string {
  if (scale === "month") return MONTH.format(at(day));
  const { from, to } = visibleRange(scale, day);
  return SPAN.formatRange(at(from), at(to));
}

/** «lunes, 5 de enero». */
export const longDay = (day: string): string => LONG.format(at(day));

/** Lo de cada día, en su orden. A mano: `Map.groupBy` falta en Safari anterior a 17.4. */
export function byDay<T extends { day: string }>(items: readonly T[]): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const item of items) {
    const list = days.get(item.day);
    if (list === undefined) days.set(item.day, [item]);
    else list.push(item);
  }
  return days;
}
