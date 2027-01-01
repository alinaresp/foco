// repo.env-vars: las variables de los archivos de ejemplo y de producción las lee alguien, y ninguna se valida
// sin que nadie la use.
//
// Una variable cuenta como usada si el código la lee (`env.X`, `env["X"]`), no si la nombra.
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { $ } from "bun";
import { validated } from "./env";

const repo = join(import.meta.dir, "..");

/** Si el código lee la variable; nombrarla en un comentario o en un texto no es leerla. */
const reads = (code: string, name: string) =>
  new RegExp(`\\benv(?:\\.${name}\\b|\\["${name}"\\])`, "i").test(
    code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1"),
  );

describe("repo.env-vars", () => {
  test("leer una variable no es nombrarla", () => {
    expect(reads("const x = env.LOG_LEVEL;", "LOG_LEVEL")).toBe(true);
    expect(reads('process.env["LOG_LEVEL"]', "LOG_LEVEL")).toBe(true);
    expect(reads("// env.LOG_LEVEL\n/* env.LOG_LEVEL */", "LOG_LEVEL")).toBe(false);
    expect(reads('log("falta LOG_LEVEL"); env.LOG_LEVELS', "LOG_LEVEL")).toBe(false);
  });

  test("toda variable del entorno de ejemplo y de producción la lee alguien", async () => {
    const known = await validated();
    const unread: string[] = [];
    for (const file of [".env.example", "compose.coolify.yml"]) {
      const text = await Bun.file(join(repo, file)).text();
      const names =
        file === ".env.example"
          ? [...text.matchAll(/^#? ?([A-Z][A-Z_]+)=/gm)]
          : [...text.matchAll(/^ {6}([A-Z][A-Z_0-9]+): /gm)];
      expect(names.length).toBeGreaterThan(5);
      for (const [, name] of names) {
        // SERVICE_* las lee Coolify, no Foco.
        if (!name!.startsWith("SERVICE_") && !known.includes(name!)) {
          unread.push(`${relative(repo, join(repo, file))}: ${name}`);
        }
      }
    }
    expect(unread).toEqual([]);
  });

  test("ninguna variable se valida sin que nadie la use", async () => {
    const code = (
      await $`git ls-files -z -co --exclude-standard -- 'apps/*/src/*.ts' 'apps/*/src/*.tsx' 'packages/*/src/*.ts'`
        .cwd(repo)
        .quiet()
        .text()
    )
      .split("\0")
      .filter((file) => /\.tsx?$/.test(file) && !/(\.test\.tsx?|core\/src\/env\.ts)$/.test(file));
    const texts = await Promise.all(
      code
        .filter((file) => existsSync(join(repo, file)))
        .map((file) => Bun.file(join(repo, file)).text()),
    );
    const all = texts.join("\n");
    const unused = (await validated()).filter((name) => !reads(all, name));
    expect(unused).toEqual([]);
  });
});
