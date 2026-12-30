// Qué punto se marca en el móvil: la columna que se ve, o ninguno en «Nueva columna».
import { expect, test } from "bun:test";
import { currentColumn } from "./current-column";

/** Columnas de 300 px con 16 de separación; `hidden`, algo plegado tras la última. */
const at = (scrollLeft: number, columns: number, hidden = false) => {
  const lefts = Array.from({ length: columns }, (_, index) => index * 316);
  const boxes = lefts.map((left) => ({ left, shown: true }));
  return currentColumn({
    scrollLeft,
    clientWidth: 343,
    scrollWidth: columns * 316 - 16,
    boxes: hidden ? [...boxes, { left: 0, shown: false }] : boxes,
  });
};

test("la que está más a la izquierda, y la última en el borde derecho", () => {
  expect([at(0, 4), at(316, 4), at(500, 4)]).toEqual([0, 1, 2]);
  expect(at(4 * 316 - 16 - 343, 4)).toBe(3);
  // Una sola: nada que desplazar.
  expect(at(0, 1)).toBe(0);
});

test("lo plegado no cuenta como columna: en el borde derecho sigue marcada la última", () => {
  expect(at(4 * 316 - 16 - 343, 4, true)).toBe(3);
  expect(at(316, 4, true)).toBe(1);
});
