// Cuándo se avisa de un vencimiento, en la zona de quien lo recibe.
import { expect, test } from "bun:test";
import { isDueSoon } from "./due";

const soon = (dueDate: string, dueTime: string | null, zone: string, at: string) =>
  isDueSoon({ dueDate, dueTime }, zone, Temporal.Instant.from(at));

test("dates.today-uses-account-timezone: sin hora, desde las 9:00 del día anterior de cada zona", () => {
  const due = (zone: string, at: string) => soon("2026-01-06", null, zone, at);
  expect(due("UTC", "2026-01-05T08:59:59Z")).toBe(false);
  expect(due("UTC", "2026-01-05T09:00:00Z")).toBe(true);
  expect(due("Asia/Tokyo", "2026-01-04T23:59:59Z")).toBe(false);
  expect(due("Asia/Tokyo", "2026-01-05T00:00:00Z")).toBe(true);
  // El día que vence ya no es un aviso próximo.
  expect(due("Asia/Tokyo", "2026-01-05T14:59:59Z")).toBe(true);
  expect(due("Asia/Tokyo", "2026-01-05T15:00:00Z")).toBe(false);
  expect(due("America/Los_Angeles", "2026-01-05T16:59:59Z")).toBe(false);
  expect(due("America/Los_Angeles", "2026-01-05T17:00:00Z")).toBe(true);
  // Una zona que no existe cuenta como UTC.
  expect(due("Marte/Base", "2026-01-05T09:00:00Z")).toBe(true);
});

test("con hora, 24 horas antes de esa hora en su zona, y hasta ella", () => {
  const due = (at: string) => soon("2026-01-06", "17:30:00", "America/Bogota", at);
  expect(due("2026-01-05T22:29:59Z")).toBe(false);
  expect(due("2026-01-05T22:30:00Z")).toBe(true);
  expect(due("2026-01-06T22:29:59Z")).toBe(true);
  expect(due("2026-01-06T22:30:00Z")).toBe(false);
});

test("un cambio de hora no lo adelanta ni lo salta", () => {
  // En Madrid, el 29 de marzo de 2026 a las 2:00 pasan a ser las 3:00.
  expect(soon("2026-03-30", null, "Europe/Madrid", "2026-03-29T06:59:59Z")).toBe(false);
  expect(soon("2026-03-30", null, "Europe/Madrid", "2026-03-29T07:00:00Z")).toBe(true);
  // Vence a una hora que ese día no existe: vale la siguiente.
  expect(soon("2026-03-29", "02:30", "Europe/Madrid", "2026-03-29T01:29:59Z")).toBe(true);
  expect(soon("2026-03-29", "02:30", "Europe/Madrid", "2026-03-29T01:30:00Z")).toBe(false);
});
