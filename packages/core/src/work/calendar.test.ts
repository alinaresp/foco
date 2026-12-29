// dates.overdue-counts-time: cuándo está vencida una tarea, con la zona de quien la mira.
import { describe, expect, test } from "bun:test";
import { calendarAt, dueGroup } from "./calendar";

// Lunes 21 de diciembre: las 10:00 en Madrid, las 18:00 en Tokio.
const NOW = Temporal.Instant.from("2026-12-21T09:00:00Z");
const madrid = calendarAt("Europe/Madrid", NOW);
const due = (dueDate: string | null, dueTime: string | null = null, finished = false) => ({
  dueDate,
  dueTime,
  finished,
});

describe("dates.overdue-counts-time", () => {
  test.each([
    ["ayer, sin hora", due("2026-12-20"), "overdue"],
    ["hoy, sin hora: hasta que acabe el día", due("2026-12-21"), "today"],
    ["hoy, un minuto antes", due("2026-12-21", "10:01"), "today"],
    ["hoy, en su minuto", due("2026-12-21", "10:00"), "overdue"],
    ["hoy, ya pasada", due("2026-12-21", "00:00"), "overdue"],
    ["mañana, a una hora ya pasada hoy", due("2026-12-22", "09:00"), "week"],
    ["terminada, de ayer", due("2026-12-20", null, true), "past"],
    ["terminada, de hoy y con la hora pasada", due("2026-12-21", "09:00", true), "today"],
    ["terminada, sin fecha", due(null, null, true), "none"],
  ] as const)("%s", (_, task, group) => {
    expect(dueGroup(task, madrid)).toBe(group);
  });

  test("el día que cambia la hora, cuenta el instante y no lo que marca el reloj", () => {
    const at = (now: string, dueDate: string, times: string[]) => {
      const calendar = calendarAt("Europe/Madrid", Temporal.Instant.from(now));
      return times.map((time) => dueGroup(due(dueDate, time), calendar));
    };
    // El 29 de marzo, a las 2:00 pasan a ser las 3:00: las 2:30 no existen y valen las 3:30.
    const spring = ["01:59", "02:30", "03:00", "03:01"];
    const [late, soon] = ["overdue", "today"] as const;
    expect(at("2026-03-29T01:00:00Z", "2026-03-29", spring)).toEqual([late, soon, late, soon]);
    expect(at("2026-03-29T01:29:00Z", "2026-03-29", spring)).toEqual([late, soon, late, late]);
    expect(at("2026-03-29T01:30:00Z", "2026-03-29", spring)).toEqual([late, late, late, late]);
    // El 25 de octubre, a las 3:00 vuelven a ser las 2:00: lo vencido no deja de estarlo.
    const autumn = ["02:10", "02:30", "03:00"];
    expect(at("2026-10-25T00:20:00Z", "2026-10-25", autumn)).toEqual([late, soon, soon]);
    expect(at("2026-10-25T00:30:00Z", "2026-10-25", autumn)).toEqual([late, late, soon]);
    expect(at("2026-10-25T01:00:00Z", "2026-10-25", autumn)).toEqual([late, late, soon]);
    expect(at("2026-10-25T02:00:00Z", "2026-10-25", autumn)).toEqual([late, late, late]);
  });

  test("la misma hora está vencida en una zona y en otra no", () => {
    const task = due("2026-12-21", "15:00");
    expect(dueGroup(task, madrid)).toBe("today");
    expect(dueGroup(task, calendarAt("Asia/Tokyo", NOW))).toBe("overdue");
  });
});
