// auth.rate-limit-sign-in: qué gasta y qué devuelve cada intento de entrada (TRD D19).
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { createSignInLimits } from "./sign-in-limits";

const EMAIL = "ana@foco.test";
/** La ventana del email dura menos que la de la pareja: así se ve qué gasta cada una. */
const limits = () =>
  createSignInLimits({
    perEmailAndIp: { points: 3, durationSeconds: 600 },
    perEmail: { points: 4, durationSeconds: 60 },
  });
const later = (seconds: number) => setSystemTime(Date.now() + seconds * 1_000);

afterEach(() => {
  setSystemTime();
});

test("lo que se rechaza no gasta: al entrar bien quien estaba en curso, cabe otro intento", async () => {
  const limit = limits();
  for (const ip of ["a", "b", "c"]) await limit.take(EMAIL, ip);
  const inFlight = await limit.take(EMAIL, "d");
  for (const ip of ["e", "f"]) expect(await limit.take(EMAIL, ip)).toBeNull();
  await inFlight!.succeeded();
  expect(await limit.take(EMAIL, "e")).not.toBeNull();
  expect(await limit.take(EMAIL, "f")).toBeNull();
});

test("un rechazo por el tope del email no gasta el de esa IP", async () => {
  const limit = limits();
  for (const ip of ["a", "b", "c", "d"]) await limit.take(EMAIL, ip);
  for (let i = 0; i < 5; i += 1) expect(await limit.take(EMAIL, "dueña")).toBeNull();
  later(61);
  expect(await limit.take(EMAIL, "dueña")).not.toBeNull();
});

test("entrar bien cuando ya pasó la ventana no regala un intento en la siguiente", async () => {
  const limit = limits();
  const slow = await limit.take(EMAIL, "a");
  later(61);
  await slow!.succeeded();
  for (const ip of ["b", "c", "d", "e"]) expect(await limit.take(EMAIL, ip)).not.toBeNull();
  expect(await limit.take(EMAIL, "f")).toBeNull();
});

test("una ráfaga a la vez no pasa del tope; el email cuenta sin mayúsculas ni espacios", async () => {
  const limit = limits();
  const same = await Promise.all(Array.from({ length: 10 }, () => limit.take(EMAIL, "a")));
  expect(same.filter((attempt) => attempt !== null)).toHaveLength(3);
  expect(await limit.take(" ANA@foco.test ", "a")).toBeNull();
  expect(await limit.take("otra@foco.test", "a")).not.toBeNull();
});
