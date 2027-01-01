// La especificación vive en `docs/`, que no se publica: es un repositorio git aparte dentro de este. Los tests
// que comparan el código con ella leen un extracto, `spec/`, con solo las tablas que necesitan; así corren
// enteros también en la CI. scripts/spec.test.ts comprueba, donde está `docs/`, que el extracto es el de hoy.
//
//   bun run spec     vuelve a sacarlo, después de cambiar esas tablas
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const repo = join(import.meta.dirname, "..");

/** Si esta copia tiene la especificación completa; un clon de lo publicado, no. */
export const hasDocs = existsSync(join(repo, "docs/TRD.md"));

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  if (from === -1 || to === -1) throw new Error(`no encuentro «${start}» … «${end}»`);
  return text.slice(from, to);
}

const rows = (text: string) => text.split("\n").filter((line) => line.startsWith("|"));

/** Los comandos del CLI y las tools MCP con sus scopes (TRD §10). */
export function cliOf(trd: string): string {
  const section = between(trd, "## 10. CLI y MCP\n", "\n## 11. ");
  const commands = /^```\n[\s\S]*?^```$/m.exec(section)?.[0];
  const tools = section.slice(section.indexOf("**Tools MCP.**"));
  const total = /^Total: [^.]*\./m.exec(tools)?.[0];
  if (commands === undefined || total === undefined)
    throw new Error("TRD §10 ha cambiado de forma");
  return ["## 10. CLI y MCP", commands, "**Tools MCP.**", rows(tools).join("\n"), total, ""].join(
    "\n\n",
  );
}

/** Los colores de cada tema y los pares que deben contrastar (DESIGN-SYSTEM §2). */
export function colorsOf(designSystem: string): string {
  const pairs = "### Contraste verificado";
  const end = "### Roles semánticos";
  return [
    "## 2. Color",
    rows(between(designSystem, "## 2. Color\n", pairs)).join("\n"),
    pairs,
    rows(between(designSystem, pairs, end)).join("\n"),
    end,
    "",
  ].join("\n\n");
}

const EXTRACTS = [
  { from: "docs/TRD.md", to: "spec/cli.md", of: cliOf },
  { from: "docs/DESIGN-SYSTEM.md", to: "spec/colores.md", of: colorsOf },
] as const;

const text = (path: string) => readFileSync(join(repo, path), "utf8");

/** Un extracto, como está en el repo. */
export const spec = (name: "cli" | "colores") => text(`spec/${name}.md`);

/** Los extractos que no coinciden con `docs/`. */
export const outdated = () =>
  EXTRACTS.filter(({ from, to, of }) => !existsSync(join(repo, to)) || text(to) !== of(text(from)));

if (import.meta.main) {
  if (!hasDocs) throw new Error("no está docs/: el extracto se saca donde está la especificación");
  for (const { from, to, of } of outdated()) {
    writeFileSync(join(repo, to), of(text(from)));
    console.log(`${to}, de ${from}`);
  }
}
