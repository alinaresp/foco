import { expect, test } from "bun:test";
import { excerptOf } from "./excerpt";

const filler = (words: number) => Array.from({ length: words }, () => "relleno").join(" ");

test("uno corto va entero, en una línea", () => {
  expect(excerptOf("Hola,\n\n  qué tal", "tal")).toBe("Hola, qué tal");
});

test("de uno largo, el trozo donde está, sin mirar tildes ni mayúsculas", () => {
  const body = `${filler(60)} La Canción nueva ${filler(60)}`;
  for (const query of ["cancion", "CANCIÓN", "canc", "nada cancio\u0301n"]) {
    const cut = excerptOf(body, query);
    expect(cut).toContain("La Canción nueva");
    expect(cut).toMatch(/^….*…$/);
    expect(cut.length).toBeLessThanOrEqual(162);
  }
});

test("solo al principio de una palabra; si no está tal cual, desde el principio", () => {
  const body = `${filler(60)} descanción ${filler(60)} canción final`;
  expect(excerptOf(body, "cancion")).toEndWith("canción final");
  expect(excerptOf(body, "otra")).toStartWith("relleno relleno");
});

test("si solo comparten la raíz, donde está la más parecida", () => {
  const body = `Un trabalenguas. ${filler(60)} trabajando en ello ${filler(60)}`;
  expect(excerptOf(body, "trabajar")).toContain("trabajando en ello");
  expect(excerptOf(body, "tras")).toStartWith("Un trabalenguas");
  // Una corta, si está entera.
  const short = `${filler(60)} sólido y sol ${filler(60)}`;
  expect(excerptOf(short, "soles")).toContain("y sol");
  expect(excerptOf(`Sola. ${short}`, "soles")).toContain("y sol");
});

test("no parte un emoji ni se rompe con signos", () => {
  const body = "🙂".repeat(400);
  expect(excerptOf(body, "🙂 .*(")).toBe(`${"🙂".repeat(160)}…`);
});
