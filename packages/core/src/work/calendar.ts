// "Hoy" y "esta semana" de una cuenta (PRD §7.6, FLUJO §6): se calculan en el servidor con la zona
// horaria de la cuenta y la semana de lunes a domingo, para que web, CLI y MCP coincidan
// (dates.today-uses-account-timezone). Las fechas de las tareas son días, y horas si las tienen, sin
// zona: se leen en la de quien mira.
import { and, eq, gt, inArray, isNull, lt, not, or, type SQL, sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { user } from "../db/schema/auth";
import { columns, tasks } from "../db/schema/work";
import type { DueGroup, TaskDueGroup } from "../schemas/task-list";

interface TimeRange {
  from: Temporal.PlainTime;
  /** Incluida. */
  to: Temporal.PlainTime;
}

/** Uno solo, hasta ahora, menos el día en que cambia la hora: una que ese día no existe vale la siguiente, y
 * una que se repite, la primera vez, como al avisar de un vencimiento. Ese día se mira minuto a minuto. */
function passedToday(now: Temporal.ZonedDateTime): TimeRange[] {
  const midnight = new Temporal.PlainTime();
  if (now.hoursInDay === 24) return [{ from: midnight, to: now.toPlainTime() }];
  const ranges: TimeRange[] = [];
  let open = false;
  for (let minute = 0; minute < 24 * 60; minute += 1) {
    const time = midnight.add({ minutes: minute });
    const at = now.toPlainDate().toZonedDateTime({ timeZone: now.timeZoneId, plainTime: time });
    const passed = Temporal.ZonedDateTime.compare(at, now) <= 0;
    if (passed && open) ranges.at(-1)!.to = time;
    else if (passed) ranges.push({ from: time, to: time });
    open = passed;
  }
  return ranges;
}

export interface AccountCalendar {
  timeZone: string;
  today: Temporal.PlainDate;
  /** Las horas de hoy que ya han pasado, por tramos. */
  passed: readonly TimeRange[];
  /** El domingo de esta semana (lunes a domingo). */
  weekEnd: Temporal.PlainDate;
}

/** Una zona que Temporal no conoce (dato antiguo o manipulado) cuenta como UTC. */
function zoneOrUtc(zone: string): string {
  try {
    Temporal.Now.instant().toZonedDateTimeISO(zone);
    return zone;
  } catch {
    return "UTC";
  }
}

export function calendarAt(timeZone: string, now: Temporal.Instant): AccountCalendar {
  const zone = zoneOrUtc(timeZone);
  const local = now.toZonedDateTimeISO(zone);
  const today = local.toPlainDate();
  let passed: TimeRange[] | undefined;
  return {
    timeZone: zone,
    today,
    // Solo al agrupar tareas: casi nadie más que pide la zona o el día lo necesita.
    get passed() {
      return (passed ??= passedToday(local));
    },
    weekEnd: today.add({ days: 7 - today.dayOfWeek }),
  };
}

/** El calendario de la cuenta en `now` (por defecto, ahora); sin cuenta (sistema), en UTC. */
export async function accountCalendar(
  tx: Tx,
  userId: string | null,
  now: Temporal.Instant = Temporal.Now.instant(),
): Promise<AccountCalendar> {
  if (userId === null) return calendarAt("UTC", now);
  const [row] = await tx.select({ timeZone: user.timezone }).from(user).where(eq(user.id, userId));
  return calendarAt(row?.timeZone ?? "UTC", now);
}

/** Hecha o cerrada: su fecha ya no apremia. */
export const isFinished = (category: string | null | undefined): boolean =>
  category === "done" || category === "closed";

/** Vencida es sin terminar y con su día pasado o, si tiene hora, desde esa hora (PRD DP-33). */
export function dueGroup(
  task: { dueDate: string | null; dueTime: string | null; finished: boolean },
  calendar: AccountCalendar,
): TaskDueGroup {
  if (task.dueDate === null) return "none";
  const date = Temporal.PlainDate.from(task.dueDate);
  const vsToday = Temporal.PlainDate.compare(date, calendar.today);
  if (vsToday < 0) return task.finished ? "past" : "overdue";
  if (vsToday === 0) {
    const late =
      !task.finished &&
      task.dueTime !== null &&
      calendar.passed.some(
        ({ from, to }) =>
          Temporal.PlainTime.compare(from, task.dueTime!) <= 0 &&
          Temporal.PlainTime.compare(task.dueTime!, to) <= 0,
      );
    return late ? "overdue" : "today";
  }
  return Temporal.PlainDate.compare(date, calendar.weekEnd) <= 0 ? "week" : "later";
}

/** El mismo grupo como condición SQL sobre `tasks`, con su columna unida. */
export function dueSql(group: DueGroup, calendar: AccountCalendar): SQL {
  const today = calendar.today.toString();
  const weekEnd = calendar.weekEnd.toString();
  const finished = inArray(columns.category, ["done", "closed"]);
  const ranges = calendar.passed.map(
    ({ from, to }) =>
      sql`${tasks.dueTime} BETWEEN ${from.toString()}::time AND ${to.toString()}::time`,
  );
  // Sin hora, nulo: no ha pasado.
  const passed = sql`coalesce(${or(...ranges) ?? sql`false`}, false)`;
  switch (group) {
    case "none":
      return isNull(tasks.dueDate);
    case "overdue":
      return and(
        not(finished),
        or(lt(tasks.dueDate, today), and(eq(tasks.dueDate, today), passed)),
      )!;
    case "today":
      return and(eq(tasks.dueDate, today), or(finished, not(passed)))!;
    case "week":
      return and(gt(tasks.dueDate, today), sql`${tasks.dueDate} <= ${weekEnd}`)!;
    case "later":
      return gt(tasks.dueDate, weekEnd);
  }
}
