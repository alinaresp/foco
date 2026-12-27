import { describe, expect, test } from "bun:test";
import { matching } from "./actions";

const ACTIONS = [
  { label: "Ir a Mis tareas" },
  { label: "Iniciar foco" },
  { label: "Ir a Notificaciones" },
  { label: "Buzón de avisos" },
];
const names = (text: string) => matching(ACTIONS, text).map(({ label }) => label);

describe("acciones de la paleta", () => {
  test("sin nada escrito, todas y en su orden", () => {
    expect(names("  ")).toEqual(ACTIONS.map(({ label }) => label));
  });
  test("sin mirar mayúsculas ni acentos, y con las palabras en cualquier orden", () => {
    expect(names("FÓCO")).toEqual(["Iniciar foco"]);
    expect(names("tareas ir")).toEqual(["Ir a Mis tareas"]);
    expect(names("buzon")).toEqual(["Buzón de avisos"]);
  });
  test("tienen que estar todas las palabras, y ningún signo es un operador", () => {
    expect(names("ir foco")).toEqual([]);
    expect(names(".*")).toEqual([]);
  });
});
