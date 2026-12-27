// Qué es una mención en un texto Markdown (PRD DP-07). Lo comparten el núcleo, que decide a quién se
// menciona, y la web, que las sugiere al escribir y las resalta al leer.

import type { MarkdownNode } from "./markdown-limits";

/** Lo que no puede ir pegado delante: ni un email (`ana@foco`) ni parte de una palabra o de una ruta. */
const BEFORE = String.raw`(?<![\p{L}\p{N}\p{M}_@./-])`;
const OPENS = new RegExp(`${BEFORE}@$`, "u");
const AFTER = String.raw`(?![\p{L}\p{N}\p{M}_@])`;

/** Un `@handle` en un texto que no es código; en el primer grupo, el handle. */
export const mentionPattern = () => new RegExp(`${BEFORE}@([a-z0-9_]{3,30})${AFTER}`, "giu");

const TYPING = new RegExp(`${BEFORE}@([a-z0-9_]{0,30})$`, "iu");
/** Lo que se lleva escrito de una mención justo antes del cursor; `null` si no es una. */
export const typedMention = (before: string): string | null =>
  TYPING.exec(before.slice(-40))?.[1]?.toLowerCase() ?? null;

/** Donde un `@handle` no es una mención. */
const NOT_PROSE = new Set(["code", "inlineCode", "link", "linkReference"]);

/** Recorre los textos donde puede haber menciones; lo que devuelva `replace` los sustituye. */
export function eachProse(
  tree: MarkdownNode,
  source: string,
  replace: (value: string) => MarkdownNode[],
): void {
  const pending = [tree];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.children === undefined || NOT_PROSE.has(node.type)) continue;
    const children = joinHandles(node.children, source);
    node.children = children.flatMap((child) =>
      child.type === "text" ? replace(child.value ?? "") : [child],
    );
    pending.push(...children.filter(({ type }) => type !== "text"));
  }
}

/** En `@_ana_`, Markdown ve una `@` y un énfasis: es un handle, y vuelve a ser texto. */
function joinHandles(children: MarkdownNode[], source: string): MarkdownNode[] {
  const joined: MarkdownNode[] = [];
  let glued = false;
  for (const child of children) {
    const last = joined.at(-1);
    const written = source.slice(child.position?.start.offset, child.position?.end.offset);
    const isHandle =
      (child.type === "emphasis" || child.type === "strong") &&
      last?.type === "text" &&
      // La de un email (`foo@_bar_`) no abre ninguno: el énfasis se queda como está.
      OPENS.test(last.value ?? "") &&
      /^_[a-z0-9_]*_$/i.test(written);
    if (last?.type === "text" && (isHandle || (glued && child.type === "text"))) {
      const more = isHandle ? written : (child.value ?? "");
      joined[joined.length - 1] = { type: "text", value: (last.value ?? "") + more };
    } else joined.push(child);
    glued = isHandle;
  }
  return joined;
}
