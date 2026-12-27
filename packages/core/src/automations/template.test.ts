// automations.template-injection
import { expect, test } from "bun:test";
import * as fc from "fast-check";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { COMMENT_MAX, commentBody } from "../schemas/comment";
import { automationTemplate, TEMPLATE_MAX, TEMPLATE_VARIABLES_MAX } from "../schemas/automation";
import { TASK_TITLE_MAX, taskTitle } from "../schemas/task";
import { renderTemplate } from "./template";

const values = { tarea: "Portada", clave: "FOC-1", columna: "Hecho", proyecto: "Producto" };
const withTitle = (tarea: string, template = "{{tarea}}") =>
  renderTemplate(template, { ...values, tarea });

interface Node {
  type: string;
  url?: string;
  value?: string;
  children?: Node[];
}
const parse = (source: string): Node =>
  fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }) as Node;
/** Una dirección escrita entera se enlaza sola, y solo a lo que se lee. */
function onlyText(source: string, text: string): void {
  const tree = parse(source);
  expect(textOf(tree)).toBe(text);
  const [paragraph, ...others] = tree.children!;
  expect(others).toEqual([]);
  expect(paragraph!.type).toBe("paragraph");
  for (const node of paragraph!.children!) {
    if (node.type !== "link") expect(node.type).toBe("text");
    else
      expect(["", "http://", "mailto:"].map((start) => start + textOf(node))).toContain(node.url!);
  }
}
const textOf = (node: Node): string => node.value ?? (node.children ?? []).map(textOf).join("");

test("sustituye las cuatro variables, con o sin espacio; lo demás es texto", () => {
  expect(renderTemplate("{{tarea}} {{ clave }} {{columna}} {{proyecto}}", values)).toBe(
    "Portada FOC\\-1 Hecho Producto",
  );
  const hostile = [
    "{{constructor}}",
    "{{__proto__}}",
    "{{tarea.constructor}}",
    "{{7*7}}",
    "${7*7}",
    "{{{tarea",
    "{{TAREA}}",
    "{{#each tarea}}",
  ];
  for (const template of hostile) expect(renderTemplate(template, values)).toBe(template);
});

test("una variable dentro de un valor no se sustituye, ni `$&` hace nada", () => {
  expect(textOf(parse(withTitle("{{clave}}{{proyecto}}")))).toBe("{{clave}}{{proyecto}}");
  expect(textOf(parse(withTitle("$& $1 $$ $`")))).toBe("$& $1 $$ $`");
});

test("el Markdown y el HTML de un valor se quedan en texto", () => {
  const titles = [
    "[pincha](javascript:alert(1))",
    "![x](https://a.test/x.png)",
    "<img src=x onerror=alert(1)>",
    "https://a.test/phishing",
    "www.a.test",
    "ana@a.test",
    "# Título",
    "- lista",
    "1. lista",
    "1) lista",
    "> cita",
    "| a | b |",
    "~~no~~ **sí** `code`",
    "&lt;b&gt;",
    "[^1]",
    "===",
    "\\",
  ];
  for (const title of titles) {
    onlyText(withTitle(title), title);
  }
});

test("propiedad: cualquier título válido se lee igual y no añade ningún formato", () => {
  fc.assert(
    fc.property(fc.string({ unit: "binary", minLength: 1, maxLength: 80 }), (raw) => {
      const title = taskTitle.safeParse(raw);
      fc.pre(title.success);
      onlyText(`x ${withTitle(title.data!)} x`, `x ${title.data!} x`);
    }),
    { numRuns: 500 },
  );
});

test("solo se sustituye donde hay texto: un título no decide adónde lleva nada", () => {
  const untouched = [
    "[Abrir]({{tarea}})",
    "[Abrir](https://a.test/{{tarea}})",
    '[Abrir](<{{tarea}}> "{{clave}}")',
    "![{{tarea}}]({{tarea}})",
    "https://a.test/{{tarea}}",
    "www.a.test/{{tarea}}",
    "`{{tarea}}`",
    "```\n{{tarea}}\n```",
    '<a href="{{tarea}}">',
    "[Abrir][ref]\n\n[ref]: https://a.test/{{tarea}}",
  ];
  for (const template of untouched) {
    expect(withTitle("//malo.test", template)).toBe(template);
  }
  // Junto a una dirección, en el texto de un enlace, en una lista o en una tabla, sí.
  const title = "Portada";
  expect(withTitle(title, "ana@a.test {{tarea}} https://a.test {{tarea}}")).toBe(
    "ana@a.test Portada https://a.test Portada",
  );
  expect(withTitle(title, "[{{tarea}}](https://a.test)")).toBe("[Portada](https://a.test)");
  expect(withTitle(title, "- **{{tarea}}**\n- @ana, {{tarea}}")).toBe(
    "- **Portada**\n- @ana, Portada",
  );
  expect(withTitle("a | b", "| x |\n| - |\n| {{tarea}} |")).toBe("| x |\n| - |\n| a \\| b |");
});

test("lo más largo que se puede escribir cabe en un comentario; con más variables, no se guarda", () => {
  const variables = "{{tarea}}".repeat(TEMPLATE_VARIABLES_MAX);
  const template = variables + "x".repeat(TEMPLATE_MAX - variables.length);
  expect(automationTemplate.safeParse(template).success).toBe(true);
  const body = withTitle("*".repeat(TASK_TITLE_MAX), template);
  expect(body.length).toBeLessThanOrEqual(COMMENT_MAX);
  expect(commentBody.safeParse(body).success).toBe(true);
  expect(automationTemplate.safeParse(`${variables}{{ clave }}`).success).toBe(false);
  expect(automationTemplate.safeParse("x".repeat(TEMPLATE_MAX + 1)).success).toBe(false);
  expect(automationTemplate.safeParse(" \u200b ").success).toBe(false);
});
