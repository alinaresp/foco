import { expect, test } from "bun:test";
import { excerptOf as cutOf, wordsNear } from "./excerpt";

/** Sin palabras que solo compartan la raíz. */
const excerptOf = (body: string, query: string, related: ReadonlySet<string> = new Set()) =>
  cutOf(body, query, related);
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

test("si solo comparten la raíz, donde está la primera que la base dice que la tiene", () => {
  const body = `Un trabalenguas. ${filler(60)} trabajando en ello ${filler(60)} trabajo`;
  expect(wordsNear(body, "trabajar")).toEqual(["trabajando", "trabajo", "trabalenguas"]);
  const cut = excerptOf(body, "trabajar", new Set(["trabajando", "trabajo"]));
  expect(cut).toContain("trabajando en ello");
  expect(excerptOf(body, "trabajar", new Set())).toStartWith("Un trabalenguas");
  // Aunque antes haya muchas que se parecen menos.
  const many = Array.from({ length: 300 }, (_, n) => `tr${n}`).join(" ");
  expect(wordsNear(`${many} trabajando`, "trabajar")[0]).toBe("trabajando");
  // Si alguna está tal cual, o cabe entero, no hay nada que preguntar.
  expect(wordsNear(body, "trabajo")).toEqual([]);
  expect(wordsNear("Un trabajo", "trabajar")).toEqual([]);
});

test("no parte un emoji ni se rompe con signos", () => {
  const body = "🙂".repeat(400);
  expect(excerptOf(body, "🙂 .*(")).toBe(`${"🙂".repeat(160)}…`);
});
