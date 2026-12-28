import { describe, expect, test } from "bun:test";
import type { TaskList } from "@foco/core";
import {
  applyMove,
  type Board,
  choicePlan,
  confirmed,
  dropPlan,
  heirOf,
  type MovePlan,
  sidePlan,
  stepPlan,
} from "./move-plan";

type Card = TaskList["tasks"][number];

/** `a: ["1", "2"]` → la columna `a` con esas dos tarjetas; `hidden`, las que no se enseñan. */
function board(columns: Record<string, string[]>, hidden: Record<string, number> = {}): Board {
  return {
    columns: Object.keys(columns).map((id) => ({
      id,
      name: id,
      category: "active",
      position: id,
      hidden: hidden[id] ?? 0,
    })),
    tasks: Object.entries(columns).flatMap(([columnId, ids]) =>
      ids.map((id) => ({ id, key: `FOC-${id}`, columnId }) as Card),
    ),
  };
}
const card = (from: Board, id: string) => from.tasks.find((task) => task.id === id)!;
const run = (from: Board, id: string, plan: MovePlan) => plan(from, card(from, id));
/** Cómo queda cada columna si el plan se aplica. */
function after(from: Board, id: string, plan: MovePlan) {
  const target = run(from, id, plan);
  if (target === null) return null;
  const { tasks } = applyMove(from, card(from, id), target);
  return Object.fromEntries(
    from.columns.map(({ id: column }) => [
      column,
      tasks.filter((task) => task.columnId === column).map((task) => task.id),
    ]),
  );
}

const two = board({ a: ["1", "2", "3"], b: ["4", "5"], c: [] });

describe("soltar una tarjeta", () => {
  test("sobre la mitad de arriba o de abajo de otra", () => {
    expect(after(two, "1", dropPlan("b", { taskId: "5", edge: "top" }))).toEqual({
      a: ["2", "3"],
      b: ["4", "1", "5"],
      c: [],
    });
    expect(after(two, "1", dropPlan("b", { taskId: "5", edge: "bottom" }))).toMatchObject({
      b: ["4", "5", "1"],
    });
    expect(after(two, "1", dropPlan("b", { taskId: "4", edge: "top" }))).toMatchObject({
      b: ["1", "4", "5"],
    });
  });

  test("en el hueco de una columna va al final, también si está vacía", () => {
    expect(after(two, "1", dropPlan("b", null))).toMatchObject({ b: ["4", "5", "1"] });
    expect(after(two, "1", dropPlan("c", null))).toMatchObject({ a: ["2", "3"], c: ["1"] });
  });

  test("donde ya estaba no es un movimiento", () => {
    expect(run(two, "2", dropPlan("a", { taskId: "1", edge: "bottom" }))).toBeNull();
    expect(run(two, "2", dropPlan("a", { taskId: "3", edge: "top" }))).toBeNull();
    expect(run(two, "1", dropPlan("a", { taskId: "2", edge: "top" }))).toBeNull();
    expect(run(two, "3", dropPlan("a", null))).toBeNull();
  });

  test("sobre una que ya no está, se envía tal cual: lo dice el servidor", () => {
    expect(run(two, "1", dropPlan("b", { taskId: "ida", edge: "top" }))).toEqual({
      columnId: "b",
      afterTaskId: "ida",
    });
  });
});

describe("con el teclado", () => {
  test("a los lados, arriba de la columna vecina; en los extremos, nada", () => {
    expect(after(two, "3", sidePlan(1))).toMatchObject({ a: ["1", "2"], b: ["3", "4", "5"] });
    expect(after(two, "5", sidePlan(-1))).toMatchObject({ a: ["5", "1", "2", "3"], b: ["4"] });
    expect(run(two, "1", sidePlan(-1))).toBeNull();
    expect(run(board({ a: ["1"] }), "1", sidePlan(1))).toBeNull();
  });

  test("un puesto arriba o abajo; en los extremos, nada", () => {
    expect(after(two, "3", stepPlan(-1))).toMatchObject({ a: ["1", "3", "2"] });
    expect(after(two, "2", stepPlan(-1))).toMatchObject({ a: ["2", "1", "3"] });
    expect(after(two, "1", stepPlan(1))).toMatchObject({ a: ["2", "1", "3"] });
    expect(run(two, "1", stepPlan(-1))).toBeNull();
    expect(run(two, "3", stepPlan(1))).toBeNull();
  });

  test("la última de las que se enseñan baja si hay más debajo", () => {
    expect(run(board({ a: ["1"] }, { a: 4 }), "1", stepPlan(1))).toEqual({
      columnId: "a",
      afterTaskId: "next",
    });
  });
});

describe("«Mover a»", () => {
  test("arriba o abajo de la columna elegida", () => {
    expect(after(two, "1", choicePlan({ columnId: "b", position: "top" }))).toMatchObject({
      b: ["1", "4", "5"],
    });
    expect(after(two, "1", choicePlan({ columnId: "b", position: "bottom" }))).toMatchObject({
      b: ["4", "5", "1"],
    });
  });

  test("si ya está ahí, nada; con tarjetas sin mostrar no se sabe si es la última", () => {
    expect(run(two, "1", choicePlan({ columnId: "a", position: "top" }))).toBeNull();
    expect(run(two, "3", choicePlan({ columnId: "a", position: "bottom" }))).toBeNull();
    const partial = board({ a: ["1", "2"] }, { a: 1 });
    expect(run(partial, "2", choicePlan({ columnId: "a", position: "bottom" }))).toEqual({
      columnId: "a",
      afterTaskId: undefined,
    });
  });
});

describe("confirmado tras preguntar", () => {
  const plan = dropPlan("b", { taskId: "4", edge: "bottom" });

  test("donde decía, si la vecina sigue en la columna", () => {
    expect(after(two, "1", confirmed("b", plan))).toMatchObject({ b: ["4", "1", "5"] });
  });

  test("al final si la vecina se fue, y nada si ya está allí", () => {
    const gone = board({ a: ["1", "4"], b: ["5"] });
    expect(after(gone, "1", confirmed("b", plan))).toMatchObject({ b: ["5", "1"] });
    const there = board({ a: [], b: ["4", "1", "5"] });
    expect(run(there, "1", confirmed("b", plan))).toBeNull();
  });

  test("a la columna confirmada aunque el plan dé ahora otra", () => {
    // Alt+→ desde `a` iba a `b`; mientras se contestaba, la tarjeta pasó a `b`.
    const moved = board({ a: [], b: ["1"], c: [] });
    expect(run(moved, "1", confirmed("b", sidePlan(1)))).toEqual({
      columnId: "b",
      afterTaskId: undefined,
    });
  });
});

test("el foco lo hereda la siguiente, la anterior o la columna", () => {
  expect(heirOf(two, "2")).toEqual({ columnId: "a", next: "3" });
  expect(heirOf(two, "3")).toEqual({ columnId: "a", next: "2" });
  expect(heirOf(board({ a: ["1"] }), "1")).toEqual({ columnId: "a" });
});
