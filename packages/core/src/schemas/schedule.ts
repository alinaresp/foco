// Cuándo se dispara una regla por horario (PRD §13, D122): un cron con un vocabulario cerrado, a una hora fija
// de todos los días, de unos de la semana o de uno del mes. Como mucho una vez al día: nada de «cada minuto».
/** En el orden de la semana; 0 es domingo, como en cron. */
export const CRON_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;
export type CronWeekday = (typeof CRON_WEEKDAYS)[number];
/** El último día del mes, sea el que sea. */
export const CRON_LAST_DAY = "L";

export interface Schedule {
  hour: number;
  minute: number;
  /** Vacío, todos. */
  weekdays: readonly CronWeekday[];
  /** De 1 a 31 o `CRON_LAST_DAY`; `null`, todos. Un mes sin ese día se salta. */
  monthDay: number | typeof CRON_LAST_DAY | null;
}

export const cronText = ({ hour, minute, weekdays, monthDay }: Schedule): string => {
  const days = CRON_WEEKDAYS.filter((day) => weekdays.includes(day));
  return `${minute} ${hour} ${monthDay ?? "*"} * ${days.length === 0 ? "*" : days.join(",")}`;
};

/** `null` si no es de los que se admiten, escrito tal como lo escribe `cronText`. */
export function parseCron(text: string): Schedule | null {
  const found = /^(\d{1,2}) (\d{1,2}) (\*|L|\d{1,2}) \* (\*|[0-6](?:,[0-6]){0,6})$/.exec(text);
  if (found === null) return null;
  const [, minute, hour, day, week] = found;
  const monthDay = day === "*" ? null : day === CRON_LAST_DAY ? CRON_LAST_DAY : Number(day);
  const named = week === "*" ? [] : week!.split(",").map(Number);
  const schedule: Schedule = {
    minute: Number(minute),
    hour: Number(hour),
    weekdays: CRON_WEEKDAYS.filter((one) => named.includes(one)),
    monthDay,
  };
  if (schedule.minute > 59 || schedule.hour > 23) return null;
  if (typeof monthDay === "number" && (monthDay < 1 || monthDay > 31)) return null;
  // Con los dos, cron lo hace si se cumple cualquiera: no es lo que se entiende al leerlo.
  if (monthDay !== null && named.length > 0) return null;
  return cronText(schedule) === text ? schedule : null;
}
