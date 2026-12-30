import { expect, test } from "bun:test";
import { byDay, isDay, longDay, ownRange, rangeTitle, shiftDay, visibleRange } from "./range";

test("un mes se ve en seis semanas de lunes a domingo; una semana, entera", () => {
  expect(visibleRange("month", "2026-01-15")).toEqual({ from: "2025-12-29", to: "2026-02-08" });
  // Empieza en lunes: ese es el primer día.
  expect(visibleRange("month", "2026-06-30")).toEqual({ from: "2026-06-01", to: "2026-07-12" });
  expect(visibleRange("week", "2026-01-11")).toEqual({ from: "2026-01-05", to: "2026-01-11" });
  expect(ownRange("month", "2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  expect(ownRange("week", "2026-01-05")).toEqual({ from: "2026-01-05", to: "2026-01-11" });
});

test("el de al lado, sin saltarse un mes corto", () => {
  expect(shiftDay("month", "2026-01-31", 1)).toBe("2026-02-01");
  expect(shiftDay("month", "2026-01-31", -1)).toBe("2025-12-01");
  expect(shiftDay("week", "2025-12-31", 1)).toBe("2026-01-07");
});

test("solo días que existen", () => {
  expect(["2026-02-28", "2028-02-29", "1970-01-01", "2199-12-31"].every(isDay)).toBe(true);
  for (const bad of ["2026-02-29", "2026-13-01", "2026-1-1", "9999-12-31", "0001-01-01", "hoy", ""])
    expect(isDay(bad), bad).toBe(false);
});

test("agrupa por día sin `Map.groupBy`, que falta en Safari anterior a 17.4", () => {
  const items = [
    { day: "2026-01-05", id: 1 },
    { day: "2026-01-06", id: 2 },
    { day: "2026-01-05", id: 3 },
  ];
  const modern = Map.groupBy;
  try {
    Object.assign(Map, { groupBy: undefined });
    expect([...byDay(items)]).toEqual([
      ["2026-01-05", [items[0]!, items[2]!]],
      ["2026-01-06", [items[1]!]],
    ]);
  } finally {
    Map.groupBy = modern;
  }
});

test("los títulos, en español y sin depender de la zona", () => {
  expect(rangeTitle("month", "2026-01-01")).toBe("enero de 2026");
  expect(rangeTitle("week", "2026-01-07")).toMatch(/^5.+11 ene 2026$/);
  expect(longDay("2026-01-05")).toBe("lunes, 5 de enero");
});
