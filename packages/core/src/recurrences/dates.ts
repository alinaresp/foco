// Las fechas de una regla. Son días del calendario, sin hora ni zona, y se calculan en UTC: en una zona
// con cambio de horario a medianoche, `rrule-temporal` se salta el día en que esa hora no existe
// (recurrence.dst-double-fire). La zona solo decide qué día es hoy.
import { RRuleTemporal } from "rrule-temporal";
import { type RecurrenceRule, WEEKDAYS } from "../schemas/recurrence";

type Day = Temporal.PlainDate;
/** Lo que admite la fecha de una tarea. */
const LAST = "9999-12-31";

const at = (day: Day) => day.toZonedDateTime("UTC");

function iterator({ freq, interval, weekdays, monthDay }: RecurrenceRule, from: Day) {
  return new RRuleTemporal({
    freq,
    interval,
    ...(weekdays.length === 0 ? {} : { byDay: [...weekdays] }),
    ...(monthDay === null ? {} : { byMonthDay: [monthDay] }),
    tzid: "UTC",
    dtstart: at(from),
  });
}

/** Con el día de la semana o del mes de `from`, si la regla no lo dice. */
export function anchored(rule: RecurrenceRule, from: Day): RecurrenceRule {
  if (rule.freq === "WEEKLY" && rule.weekdays.length === 0) {
    return { ...rule, weekdays: [WEEKDAYS[from.dayOfWeek - 1]!] };
  }
  if (rule.freq === "MONTHLY" && rule.monthDay === null) return { ...rule, monthDay: from.day };
  return rule;
}

/** La primera después de `from`, la fecha de la tarea, que no haya pasado en `today`; `null` si no hay
 * ninguna, como el día 30 cada doce meses desde febrero. */
export function nextDate(rule: RecurrenceRule, from: Day, today: Day): Day | null {
  const after = from.add({ days: 1 });
  const since = Temporal.PlainDate.compare(after, today) > 0 ? after : today;
  let found: Temporal.ZonedDateTime | null;
  try {
    found = iterator(rule, from).next(at(since), true);
  } catch (error) {
    // Así dice la librería que ha buscado demasiado: con este vocabulario, solo si no hay ninguna.
    if (error instanceof Error && error.message.startsWith("Maximum iterations")) return null;
    throw error;
  }
  const day = found?.toPlainDate() ?? null;
  return day === null || Temporal.PlainDate.compare(day, LAST) > 0 ? null : day;
}

/** La última hasta `today`, después de `from`: si el worker estuvo parado, las anteriores no se crean. */
export function latestDate(rule: RecurrenceRule, from: Day, today: Day): Day | null {
  const found = iterator(rule, from).previous(at(today), true);
  const day = found?.toPlainDate() ?? null;
  return day === null || Temporal.PlainDate.compare(day, from) <= 0 ? null : day;
}
