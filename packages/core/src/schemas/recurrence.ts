// Cada cuánto se repite una tarea (PRD §13, D120): una RRULE con un vocabulario cerrado. Solo días,
// semanas, meses y años, sin horas ni fin: ninguna regla puede dar más de una fecha al día.
export const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const INTERVAL_MAX = 99;
/** El último día del mes, sea el que sea. */
export const LAST_DAY = -1;
/** Cuándo se crea la siguiente: al terminar esta, o al llegar su fecha aunque siga abierta. */
export const RECURRENCE_MODES = ["done", "date"] as const;
export type RecurrenceMode = (typeof RECURRENCE_MODES)[number];

export interface RecurrenceRule {
  freq: Frequency;
  interval: number;
  /** Solo por semanas; vacío, el día de la semana de la tarea. */
  weekdays: readonly Weekday[];
  /** Solo por meses, de 1 a 31 o `LAST_DAY`; `null`, el día de la tarea. */
  monthDay: number | null;
}

/** La más larga que se admite cabe de sobra: lo demás ni se mira. */
const RULE_MAX = 100;
const PARTS = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY"]);
const oneOf = <T extends string>(list: readonly T[], value: string | undefined): T | undefined =>
  list.find((one) => one === value);

/** `null` si no es una regla de las que se admiten. */
export function parseRule(text: string): RecurrenceRule | null {
  if (text.length > RULE_MAX) return null;
  const parts = new Map<string, string>();
  for (const part of text.split(";")) {
    const [name, value, ...rest] = part.split("=");
    if (name === undefined || value === undefined || rest.length > 0) return null;
    if (!PARTS.has(name) || parts.has(name)) return null;
    parts.set(name, value);
  }
  const freq = oneOf(FREQUENCIES, parts.get("FREQ"));
  const interval = parts.get("INTERVAL") ?? "1";
  if (freq === undefined || !/^[1-9]\d?$/.test(interval)) return null;

  const days = parts.get("BYDAY");
  const named = days?.split(",").map((day) => oneOf(WEEKDAYS, day)) ?? [];
  if (named.includes(undefined) || new Set(named).size !== named.length) return null;
  if (days !== undefined && freq !== "WEEKLY") return null;

  const monthDay = parts.get("BYMONTHDAY");
  if (monthDay !== undefined && freq !== "MONTHLY") return null;
  if (monthDay !== undefined && !/^(-1|[1-9]|[12]\d|3[01])$/.test(monthDay)) return null;
  return {
    freq,
    interval: Number(interval),
    weekdays: WEEKDAYS.filter((day) => named.includes(day)),
    monthDay: monthDay === undefined ? null : Number(monthDay),
  };
}

/** Siempre escrita igual, para guardarla y compararla. */
export function ruleText({ freq, interval, weekdays, monthDay }: RecurrenceRule): string {
  return [
    `FREQ=${freq}`,
    `INTERVAL=${interval}`,
    ...(weekdays.length === 0 ? [] : [`BYDAY=${weekdays.join(",")}`]),
    ...(monthDay === null ? [] : [`BYMONTHDAY=${monthDay}`]),
  ].join(";");
}
