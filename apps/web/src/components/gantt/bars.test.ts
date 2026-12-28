import { expect, test } from "bun:test";
import { dayNumber, numberedDay } from "../calendar/range";
import { barOf, changesOf, dragged, openingDay, type Span, timeline } from "./bars";

const both: Span = { startDate: "2026-01-05", dueDate: "2026-01-09" };
const onlyDue: Span = { startDate: null, dueDate: "2026-01-09" };
const onlyStart: Span = { startDate: "2026-01-05", dueDate: null };

test("mover cambia las fechas que hay, sin inventar la otra", () => {
  expect(dragged(both, "move", 30)).toEqual({ startDate: "2026-02-04", dueDate: "2026-02-08" });
  expect(dragged(onlyDue, "move", -9)).toEqual({ startDate: null, dueDate: "2025-12-31" });
  expect(dragged(onlyStart, "move", 1)).toEqual({ startDate: "2026-01-06", dueDate: null });
});

test("estirar cambia un extremo, que no pasa del otro, y pone la fecha que faltaba", () => {
  expect(dragged(both, "due", 2)).toEqual({ ...both, dueDate: "2026-01-11" });
  expect(dragged(both, "due", -20)).toEqual({ ...both, dueDate: "2026-01-05" });
  expect(dragged(both, "start", 20)).toEqual({ ...both, startDate: "2026-01-09" });
  expect(dragged(onlyDue, "start", -2)).toEqual({ ...onlyDue, startDate: "2026-01-07" });
  expect(dragged(onlyStart, "due", 2)).toEqual({ ...onlyStart, dueDate: "2026-01-07" });
  // Hacia dentro no hay nada que estirar.
  expect(dragged(onlyDue, "start", 3)).toEqual(onlyDue);
  expect(dragged(onlyStart, "due", -3)).toEqual(onlyStart);
});

test("solo se manda lo que cambia", () => {
  expect(changesOf(both, both)).toEqual({});
  expect(changesOf(both, dragged(both, "due", 1))).toEqual({ dueDate: "2026-01-10" });
});

test("el lienzo tiene todas las barras y hoy, y un tope", () => {
  const today = dayNumber("2026-01-05");
  const span = timeline([barOf(both)!, barOf({ startDate: null, dueDate: "2026-06-01" })!], today);
  expect(numberedDay(span.from)).toBe("2025-12-22");
  expect(numberedDay(span.to)).toBe("2026-07-31");
  const far = timeline([{ from: -1_000_000, to: 3_000_000 }], today);
  expect(far.to - far.from).toBeLessThan(4000);
});

test("se abre en hoy o, si no hay ninguna cerca, en la más próxima", () => {
  const today = dayNumber("2026-01-05");
  const bar = (startDate: string, dueDate: string) => barOf({ startDate, dueDate })!;
  expect(openingDay([], today, 20)).toBe(today);
  expect(openingDay([bar("2026-01-20", "2026-01-21")], today, 20)).toBe(today);
  const far = [bar("2025-01-01", "2025-02-01"), bar("2026-03-01", "2026-03-05")];
  expect(numberedDay(openingDay(far, today, 20))).toBe("2026-03-01");
});

test("tirar de donde sea nunca deja el inicio tras el vencimiento", () => {
  const from = dayNumber("2026-02-27");
  for (const length of [0, 1, 5, 400]) {
    const span = { startDate: numberedDay(from), dueDate: numberedDay(from + length) };
    for (const grip of ["move", "start", "due"] as const) {
      for (let days = -410; days <= 410; days += 1) {
        const bar = barOf(dragged(span, grip, days))!;
        expect(bar.from).toBeLessThanOrEqual(bar.to);
        if (grip === "move") expect(bar.to - bar.from).toBe(length);
      }
    }
  }
});
