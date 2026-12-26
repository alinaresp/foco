// Menciones por `@handle` (PRD DP-07). Solo cuentan las de quien puede comentar en la tarea (PRD §5.2);
// cualquier otra se queda como texto, sin decir por qué: ni que la cuenta existe, ni que no tiene
// acceso (notifications.mention-without-access-ignored).
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import type { Tx } from "../db/client";
import { isCostly, type MarkdownNode, remarkLimits } from "../schemas/markdown-limits";
import { eachProse, mentionPattern } from "../schemas/mention";
import { readersOf } from "../work/people";
import type { ResolvedTask } from "../work/tasks";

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

/** Quién puede leer la tarea: a quien se puede asignar. */
export const taskReaders = (tx: Tx, task: ResolvedTask, level?: "comment") =>
  readersOf(
    tx,
    task,
    [task.taskId, ...(task.parentTaskId === null ? [] : [task.parentTaskId])],
    level,
  );

/** De los handles escritos, los de quien puede comentar en la tarea. */
export async function resolveMentions(
  tx: Tx,
  task: ResolvedTask,
  bodyMd: string,
  /** Las que ya tenía: siguen siendo de quien eran, aunque haya cambiado de handle. */
  known: readonly { userId: string; handle: string }[] = [],
): Promise<{
  kept: { userId: string; handle: string }[];
  added: { userId: string; handle: string }[];
}> {
  const handles = new Set(mentionedHandles(bodyMd));
  const kept = known.filter(({ handle }) => handles.has(handle));
  for (const { handle } of kept) handles.delete(handle);
  if (handles.size === 0) return { kept, added: [] };
  const already = new Set(kept.map(({ userId }) => userId));
  const added = (await taskReaders(tx, task, "comment")).flatMap(({ userId, handle }) =>
    handles.has(handle) && !already.has(userId) ? [{ userId, handle }] : [],
  );
  return { kept, added };
}
