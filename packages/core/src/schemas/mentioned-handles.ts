// Qué handles menciona un texto Markdown (PRD DP-07). El núcleo decide con esto a quién se menciona, y la
// web, si donde se está escribiendo se puede mencionar a alguien.
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { isCostly, type MarkdownNode, remarkLimits } from "./markdown-limits";
import { eachProse, mentionPattern } from "./mention";

/** Los handles escritos en el texto, en minúsculas y sin repetir. Se buscan en el mismo Markdown que
 * pinta la web: lo que está en código o en un enlace no menciona, ni un texto que se muestra tal cual
 * por lo que costaría analizarlo (TRD D70). */
export function mentionedHandles(bodyMd: string): string[] {
  if (!bodyMd.includes("@") || isCostly(bodyMd)) return [];
  const tree: MarkdownNode = fromMarkdown(bodyMd, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  remarkLimits({ source: bodyMd })(tree);
  const found = new Set<string>();
  eachProse(tree, bodyMd, (value) => {
    for (const match of value.matchAll(mentionPattern())) found.add(match[1]!.toLowerCase());
    return [];
  });
  return [...found];
}

/** ¿Sería una mención lo que se escriba tras la `@` que hay antes de `at`? No, dentro de código o de un
 * enlace. `typed`, lo que ya hay escrito de ella. */
export function canMentionAt(bodyMd: string, at: number, typed: string): boolean {
  const probe = `sonda_${"0".repeat(10)}`;
  const rest = bodyMd.slice(at).replace(/^[a-z0-9_]*/i, "");
  return mentionedHandles(bodyMd.slice(0, at - typed.length) + probe + rest).includes(probe);
}
