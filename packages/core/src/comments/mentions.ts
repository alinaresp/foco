// Menciones por `@handle` (PRD DP-07). Solo cuentan las de quien puede comentar en la tarea (PRD §5.2);
// cualquier otra se queda como texto, sin decir por qué: ni que la cuenta existe, ni que no tiene
// acceso (notifications.mention-without-access-ignored).
import type { Tx } from "../db/client";
import { readersOf } from "../work/people";
import type { ResolvedTask } from "../work/tasks";

/** Lo que está entre comillas de código no menciona a nadie. */
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;
/** Ni un email (`ana@foco`) ni parte de una palabra más larga. */
const MENTION = /(?<![\p{L}\p{N}\p{M}_@./-])@([a-z0-9_]{3,30})(?![\p{L}\p{N}\p{M}_@])/giu;

/** Los handles escritos en el texto, en minúsculas y sin repetir. */
export function mentionedHandles(bodyMd: string): string[] {
  const prose = bodyMd.replace(CODE, " ");
  return [...new Set([...prose.matchAll(MENTION)].map((match) => match[1]!.toLowerCase()))];
}

/** Quién puede leer la tarea: a quien se puede asignar. */
export const taskReaders = (tx: Tx, task: ResolvedTask, level?: "comment") =>
  readersOf(
    tx,
    task,
    [task.taskId, ...(task.parentTaskId === null ? [] : [task.parentTaskId])],
    level,
  );

/** De los mencionados en el texto, los que pueden comentar en la tarea. */
export async function resolveMentions(
  tx: Tx,
  task: ResolvedTask,
  bodyMd: string,
): Promise<{ userId: string; handle: string }[]> {
  const handles = new Set(mentionedHandles(bodyMd));
  if (handles.size === 0) return [];
  return (await taskReaders(tx, task, "comment")).flatMap(({ userId, handle }) =>
    handles.has(handle) ? [{ userId, handle }] : [],
  );
}
