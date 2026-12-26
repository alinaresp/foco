// Resalta en un comentario las menciones que lo son (`mentions`, que da la API); los demás `@handle` se
// quedan como texto. Trabaja sobre el Markdown ya analizado: ni el código ni los enlaces se tocan.
import type { MarkdownNode } from "@foco/core/markdown-limits";
import { eachProse, mentionPattern } from "@foco/core/mentions";

export function remarkMentions({ handles }: { handles: readonly string[] }) {
  const known = new Set(handles);
  const split = (value: string): MarkdownNode[] => {
    const parts: MarkdownNode[] = [];
    let from = 0;
    for (const match of value.matchAll(mentionPattern())) {
      if (!known.has(match[1]!.toLowerCase())) continue;
      if (match.index > from) parts.push({ type: "text", value: value.slice(from, match.index) });
      parts.push({
        type: "strong",
        children: [{ type: "text", value: match[0] }],
        data: { hProperties: { className: ["mention"] } },
      });
      from = match.index + match[0].length;
    }
    if (from < value.length) parts.push({ type: "text", value: value.slice(from) });
    return parts;
  };
  return (tree: MarkdownNode, file: { value: unknown }): void => {
    if (known.size > 0) eachProse(tree, String(file.value), split);
  };
}
