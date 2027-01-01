// repo.docs-links: la documentación no enlaza a nada que no exista, y las variables de entorno que
// describe la guía son las que leen los servicios (packages/core/src/env.ts), ni más ni menos.
//
// `docs/` no se publica: en un clon sin ella no hay guía que comprobar, y los enlaces que se miran son los demás.
//
// Una variable cuenta como usada si el código la lee (`env.X`, `env["X"]`), no si la nombra.
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { $ } from "bun";
import { brokenLinks, read } from "../.claude/orquestador/documentos";
import { hasDocs } from "./spec";

const repo = join(import.meta.dir, "..");
/** Las variables que valida `env.ts`. */
async function validated(): Promise<string[]> {
  const source = await Bun.file(join(repo, "packages/core/src/env.ts")).text();
  const names = [...source.matchAll(/^\s+([A-Z][A-Z_]+): (?:fromEnv\(|emailList)/gm)];
  // FOCO_ENV se resuelve aparte (TRD D30).
  return [...new Set(names.map(([, name]) => name!)), "FOCO_ENV"];
}

/** Si el código lee la variable; nombrarla en un comentario o en un texto no es leerla. */
const reads = (code: string, name: string) =>
  new RegExp(`\\benv(?:\\.${name}\\b|\\["${name}"\\])`, "i").test(
    code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1"),
  );

describe("repo.docs-links", () => {
  test("leer una variable no es nombrarla", () => {
    expect(reads("const x = env.LOG_LEVEL;", "LOG_LEVEL")).toBe(true);
    expect(reads('process.env["LOG_LEVEL"]', "LOG_LEVEL")).toBe(true);
    expect(reads("// env.LOG_LEVEL\n/* env.LOG_LEVEL */", "LOG_LEVEL")).toBe(false);
    expect(reads('log("falta LOG_LEVEL"); env.LOG_LEVELS', "LOG_LEVEL")).toBe(false);
  });

  test("ningún enlace interno de los documentos está roto", () => {
    const docs = read(repo, "folder");
    expect(docs.size).toBeGreaterThan(hasDocs ? 10 : 3);
    expect(brokenLinks(docs, (path) => existsSync(join(repo, path)))).toEqual([]);
  });

  test("docs/ no se versiona aquí: lo que entra en un commit se publica", async () => {
    expect(await $`git ls-files docs`.cwd(repo).quiet().text()).toBe("");
  });

  test.skipIf(!hasDocs)(
    "la guía describe las variables que leen los servicios, ni más ni menos",
    async () => {
      const guide = await Bun.file(join(repo, "docs/guia-completa.md")).text();
      const table = guide.slice(
        guide.indexOf("## Variables de entorno"),
        guide.indexOf("Para el CLI (en el equipo"),
      );
      const documented = [...table.matchAll(/^\| `([A-Z_]+)` \|/gm)].map(([, name]) => name!);
      expect(documented.toSorted()).toEqual((await validated()).toSorted());
    },
  );

  test.skipIf(!hasDocs)(
    "los pasos para probarlo son en la portada los de la guía, y en su orden",
    async () => {
      const orders = async (path: string, title: string) => {
        const text = await Bun.file(join(repo, path)).text();
        const [, section] = text.split(`\n## ${title}\n`);
        const [, block] = /^```bash\n([\s\S]*?)^```/m.exec(section!.split("\n## ")[0]!)!;
        return block!
          .split("\n")
          .map((line) => line.replace(/(^|\s+)#.*$/, "").trim())
          .filter((line) => line !== "");
      };
      const cover = await orders("README.md", "Probarlo en local");
      expect(cover.length).toBeGreaterThan(4);
      expect(cover).toEqual(await orders("docs/guia-completa.md", "Desarrollo local"));
    },
  );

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
