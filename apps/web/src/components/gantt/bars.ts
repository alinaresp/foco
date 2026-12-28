// Las barras del gantt: días contados desde 1970 (range.ts), sin zona. Una tarea con una sola de las dos
// fechas ocupa ese día.
import { dayNumber, numberedDay } from "../calendar/range";

export interface Span {
  startDate: string | null;
  dueDate: string | null;
}
/** Primer y último día, incluidos. */
export interface Bar {
  from: number;
  to: number;
}
/** De dónde se tira: de la barra entera o de uno de sus extremos. */
export type Grip = "move" | "start" | "due";

export function barOf({ startDate, dueDate }: Span): Bar | null {
  const from = startDate ?? dueDate;
  const to = dueDate ?? startDate;
  if (from === null || to === null) return null;
  return { from: dayNumber(from), to: dayNumber(to) };
}

/** Cómo queda al tirar `days` días. Un extremo no pasa del otro; estirar pone la fecha que faltaba. */
export function dragged(span: Span, grip: Grip, days: number): Span {
  const bar = barOf(span);
  if (bar === null || days === 0) return span;
  const { startDate, dueDate } = span;
  switch (grip) {
    case "move":
      return {
        startDate: startDate === null ? null : numberedDay(bar.from + days),
        dueDate: dueDate === null ? null : numberedDay(bar.to + days),
      };
    case "start": {
      const from = Math.min(bar.from + days, bar.to);
      return {
        startDate: from === bar.from ? startDate : numberedDay(from),
        dueDate: dueDate ?? numberedDay(bar.to),
      };
    }
    case "due": {
      const to = Math.max(bar.to + days, bar.from);
      return {
        startDate: startDate ?? numberedDay(bar.from),
        dueDate: to === bar.to ? dueDate : numberedDay(to),
      };
    }
  }
}

/** Solo lo que cambia. */
export function changesOf(before: Span, after: Span): Partial<Span> {
  return {
    ...(before.startDate === after.startDate ? {} : { startDate: after.startDate }),
    ...(before.dueDate === after.dueDate ? {} : { dueDate: after.dueDate }),
  };
}

/** Más lejos de hoy no se dibuja: una fecha del año 9999 no hace un lienzo infinito. */
const FAR = 5 * 366;
const BEFORE = 14;
const AFTER = 60;

/** Los días que ocupa el lienzo: todas las barras y hoy, con margen. */
export function timeline(bars: readonly Bar[], today: number): Bar {
  let from = today;
  let to = today;
  for (const bar of bars) {
    from = Math.min(from, bar.from);
    to = Math.max(to, bar.to);
  }
  return {
    from: Math.max(from, today - FAR) - BEFORE,
    to: Math.min(to, today + FAR) + AFTER,
  };
}

/** Qué día se enseña al abrirlo: hoy o, si por hoy no hay ninguna, la barra más cercana. */
export function openingDay(bars: readonly Bar[], today: number, days: number): number {
  const distance = (bar: Bar) =>
    bar.to < today ? today - bar.to : Math.max(0, bar.from - (today + days));
  const nearest = bars.reduce<Bar | null>(
    (best, bar) => (best === null || distance(bar) < distance(best) ? bar : best),
    null,
  );
  return nearest === null || distance(nearest) === 0 ? today : nearest.from;
}
