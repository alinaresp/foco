// Cuándo se avisa de que una tarea está a punto de vencer (PRD DP-29): sin hora, a las 9:00 del día
// anterior; con hora, 24 horas antes. Siempre en la zona de quien lo recibe.
import { calendarAt } from "../work/calendar";

const HOUR = 9;

export interface Due {
  dueDate: string;
  /** `HH:MM` o `HH:MM:SS`. */
  dueTime: string | null;
}

/** ¿Toca avisar ahora? Desde su momento hasta que llega su día o su hora: quien se entera tarde (el worker
 * estuvo parado, o le acaban de poner la fecha) aún puede reaccionar. */
export function isDueSoon(due: Due, timeZone: string, now: Temporal.Instant): boolean {
  const zone = calendarAt(timeZone, now).timeZone;
  const day = Temporal.PlainDate.from(due.dueDate);
  const at = (date: Temporal.PlainDate, time: Temporal.PlainTime | string) =>
    date.toZonedDateTime({ timeZone: zone, plainTime: time }).toInstant();
  const [from, until] =
    due.dueTime === null
      ? [
          at(day.subtract({ days: 1 }), new Temporal.PlainTime(HOUR)),
          day.toZonedDateTime(zone).toInstant(),
        ]
      : [at(day, due.dueTime).subtract({ hours: 24 }), at(day, due.dueTime)];
  return Temporal.Instant.compare(from, now) <= 0 && Temporal.Instant.compare(now, until) < 0;
}
