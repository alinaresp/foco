import { expect, test } from "bun:test";
import { DEFAULT_SHORTCUTS, isTrashKey, matchesKey } from "./shortcuts";

const press = (key: string, extra: Partial<KeyboardEvent> = {}) =>
  ({ key, ...extra }) as KeyboardEvent;

test("una tecla es su atajo sin modificadores, en mayúscula o no", () => {
  expect(matchesKey(press("m"), "m", DEFAULT_SHORTCUTS)).toBe(true);
  expect(matchesKey(press("M"), "m", DEFAULT_SHORTCUTS)).toBe(true);
  expect(matchesKey(press("e"), "m", DEFAULT_SHORTCUTS)).toBe(false);
  for (const modifier of ["altKey", "ctrlKey", "metaKey"]) {
    expect(matchesKey(press("m", { [modifier]: true }), "m", DEFAULT_SHORTCUTS)).toBe(false);
  }
});

test("con Mayús solo vale un dígito (AZERTY)", () => {
  expect(matchesKey(press("M", { shiftKey: true }), "m", DEFAULT_SHORTCUTS)).toBe(false);
  expect(matchesKey(press("1", { shiftKey: true }), "1", DEFAULT_SHORTCUTS)).toBe(true);
});

test("desactivados, ninguna tecla sola hace nada", () => {
  const off = { ...DEFAULT_SHORTCUTS, singleKey: false };
  expect(matchesKey(press("m"), "m", off)).toBe(false);
  expect(isTrashKey(press("Delete"), off)).toBe(false);
});

test("a la papelera: `Supr` o la tecla elegida, y nunca mantenida", () => {
  const own = { ...DEFAULT_SHORTCUTS, trashKey: "x" };
  expect(isTrashKey(press("Delete"), DEFAULT_SHORTCUTS)).toBe(true);
  expect(isTrashKey(press("Delete", { shiftKey: true }), DEFAULT_SHORTCUTS)).toBe(false);
  expect(isTrashKey(press("Delete", { repeat: true }), DEFAULT_SHORTCUTS)).toBe(false);
  expect(isTrashKey(press("x"), own)).toBe(true);
  expect(isTrashKey(press("Delete"), own)).toBe(false);
});
