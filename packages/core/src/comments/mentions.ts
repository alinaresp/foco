// Menciones por `@handle` (PRD DP-07). Solo cuentan las de quien puede comentar en la tarea (PRD §5.2);
// cualquier otra se queda como texto, sin decir por qué: ni que la cuenta existe, ni que no tiene
// acceso (notifications.mention-without-access-ignored).
import type { Tx } from "../db/client";
import { mentionedHandles } from "../schemas/mentioned-handles";
import { readersOf } from "../work/people";
import type { ResolvedTask } from "../work/tasks";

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
