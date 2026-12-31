// La espera creciente de lo que falla siempre.
import { expect, test } from "bun:test";
import { createBackoff } from "./backoff";

test("cada fallo seguido dobla la espera, hasta el tope; un acierto la olvida", () => {
  const backoff = createBackoff({ firstMs: 10, maxMs: 60 });
  let now = 1_000;
  const waits = [];
  for (let index = 0; index < 5; index += 1) {
    expect(backoff.ready("a", now)).toBe(true);
    const wait = backoff.failed("a", now);
    waits.push(wait);
    expect(backoff.ready("a", now + wait - 1)).toBe(false);
    now += wait;
  }
  expect(waits).toEqual([10, 20, 40, 60, 60]);
  // Lo de una no retrasa a otra.
  expect(backoff.ready("b", now - 1)).toBe(true);
  backoff.succeeded("a");
  expect(backoff.ready("a", 0)).toBe(true);
  expect(backoff.failed("a", now)).toBe(10);
});

test("lo que ya no toca se olvida: si vuelve a tocar, empieza de cero", () => {
  const backoff = createBackoff({ firstMs: 10, maxMs: 60 });
  backoff.failed("a", 0);
  backoff.failed("b", 0);
  backoff.keep(["b"]);
  expect([backoff.ready("a", 0), backoff.ready("b", 0)]).toEqual([true, false]);
});
