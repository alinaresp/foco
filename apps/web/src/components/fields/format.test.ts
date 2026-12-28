import { expect, test } from "bun:test";
import { parseNumber, shownDay, shownNumber, typedNumber } from "./format";

test("un número se lee como se escribe, con coma decimal", () => {
  for (const [typed, value] of [
    ["12", 12],
    [" -3 ", -3],
    ["12,5", 12.5],
    ["12.5", 12.5],
    ["1,234", 1.234],
    ["0", 0],
  ] as const) {
    expect(parseNumber(typed), typed).toBe(value);
  }
  for (const value of [12.5, -0.001, 1_000_000_000_000, 1e-7, 1e-21, 1.5e-90, 3]) {
    expect(parseNumber(typedNumber(value)), String(value)).toBe(value);
  }
  expect(shownNumber(12345.5)).toBe("12.345,5");
  expect(shownNumber(1e-21)).toBe(`0,${"0".repeat(20)}1`);
  expect(parseNumber(`0,${"0".repeat(100)}1`)).toBeNull();
});

test("fields.type-tampering: lo ambiguo o lo que no es un número no se adivina", () => {
  for (const typed of [
    "",
    " ",
    "1.000",
    "1.234,5",
    "1e5",
    "0x10",
    "Infinity",
    "doce",
    "3 €",
    "--1",
  ]) {
    expect(parseNumber(typed), typed).toBeNull();
  }
});

test("una fecha se ve con su año y no cambia de día", () => {
  expect(shownDay("2031-01-01")).toBe("1 ene 2031");
  expect(shownDay("0099-05-09")).toBe("9 may 99");
});
