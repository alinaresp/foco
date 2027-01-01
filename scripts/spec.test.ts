// repo.spec-extract: lo que leen los tests es lo que dice la especificación. Donde `docs/` no está (la CI o un
// clon de lo publicado) no hay con qué compararlo.
import { expect, test } from "bun:test";
import { cliOf, colorsOf, hasDocs, outdated } from "./spec";

test.skipIf(!hasDocs)("repo.spec-extract: el extracto es el de los documentos de hoy", () => {
  expect(outdated().map(({ to }) => to)).toEqual([]);
});

test("repo.spec-extract: saca solo las tablas, y falla si no las encuentra", () => {
  const trd = [
    "## 10. CLI y MCP\n\nAnálisis.\n\n```\nfoco x   F2\n```\n\nMás análisis.",
    "**Tools MCP.** Análisis.\n\n| Tool |\n|---|\n| `a` |\n\nTotal: 1 en F6. Análisis.\n\n## 11. Foco\n",
  ].join("\n\n");
  expect(cliOf(trd)).toBe(
    "## 10. CLI y MCP\n\n```\nfoco x   F2\n```\n\n**Tools MCP.**\n\n| Tool |\n|---|\n| `a` |\n\nTotal: 1 en F6.\n\n",
  );
  expect(() => cliOf(trd.replace("Total:", "Suma:"))).toThrow("TRD §10");
  expect(
    colorsOf(
      "## 2. Color\nA.\n| a |\n### Contraste verificado\nB.\n| b |\n### Roles semánticos\nC.",
    ),
  ).toBe("## 2. Color\n\n| a |\n\n### Contraste verificado\n\n| b |\n\n### Roles semánticos\n\n");
  expect(() => colorsOf("## 2. Color\n")).toThrow("no encuentro");
});
