// El comentario de una regla con sus variables sustituidas (automations.template-injection). Lo que
// escribió otra persona, un título o un nombre, entra como texto: su Markdown se escapa, y lo que
// parezca una variable dentro de un valor se queda como está, porque se sustituye en una sola pasada.
// Una dirección escrita entera se enlaza sola, como en cualquier comentario: lleva a lo que se lee.
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import type { MarkdownNode } from "../schemas/markdown-limits";
import { type TemplateVariable, templateVariable } from "../schemas/automation";

/** Lo que en Markdown abre un formato, un enlace, una lista, HTML o un enlace automático. */
const MARKUP = /[\\`*_{}[\]<>()#+\-.!|~:=@&$^]/g;

export const asPlainText = (value: string): string =>
  value.replace(/\s+/g, " ").replace(MARKUP, "\\$&");

/** Sin el paso que busca direcciones en el texto ya leído: parte los nodos y pierde dónde estaban. */
const READING = gfmFromMarkdown().map((extension) => ({ ...extension, transforms: [] }));

/** Los tramos de la plantilla que son texto. En el destino de un enlace, en código o en HTML, un título
 * decidiría algo más que lo que se lee. */
function textRanges(template: string): [number, number][] {
  const ranges: [number, number][] = [];
  const pending: MarkdownNode[] = [
    fromMarkdown(template, { extensions: [gfm()], mdastExtensions: [READING] }),
  ];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (node.type === "text" && start !== undefined && end !== undefined) ranges.push([start, end]);
    // Una dirección suelta es su propio destino.
    const bare = node.type === "link" && start !== undefined && template[start] !== "[";
    if (!bare) pending.push(...(node.children ?? []));
  }
  return ranges;
}

export function renderTemplate(template: string, values: Record<TemplateVariable, string>): string {
  const ranges = textRanges(template);
  return template.replace(templateVariable(), (written, name: string, at: number) =>
    ranges.some(([start, end]) => start <= at && at + written.length <= end)
      ? asPlainText(values[name as TemplateVariable])
      : written,
  );
}
