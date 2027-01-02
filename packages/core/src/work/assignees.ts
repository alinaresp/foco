// Cambiar los asignados de una tarea que quien llama ya tiene bloqueada, o acaba de crear. Solo se asigna
// a quien puede leerla; cualquier otro id (de otro workspace, sin grant que la cubra, inventado o mal
// formado) no existe (idor.set-assignees-non-member), tampoco si ya estaba asignado y perdió el acceso.
// Quitar a alguien no exige que lo conserve.
import { and, eq, inArray } from "drizzle-orm";
import type { Actor } from "../auth/can";
import { loadReadAccess } from "../auth/read-access";
import { taskAssignees } from "../db/schema/work";
import { Invalid, NotFound } from "../errors";
import { eventActor } from "../events/actor";
import { uuidOrNull } from "../schemas/id";
import { NothingChanged, type WriteContext } from "../usecases/define";
import { MAX_ASSIGNEES } from "./task-limits";
import { maySeeStored, type ResolvedTask } from "./tasks";
import { watchTask } from "./watchers";

function idsOf(raws: readonly string[]): Set<string> {
  if (raws.length > MAX_ASSIGNEES * 2) throw new Invalid("too_many", ["userIds"]);
  const ids = new Set<string>();
  for (const raw of raws) {
    const id = uuidOrNull(raw)?.toLowerCase();
    if (id === undefined) throw new NotFound("user");
    ids.add(id);
  }
  return ids;
}

export type AssigneeChange =
  { userIds: readonly string[] } | { add: readonly string[]; remove: readonly string[] };

export async function changeAssignees(
  { tx, emit }: Pick<WriteContext, "tx" | "emit">,
  actor: Actor,
  task: ResolvedTask,
  change: AssigneeChange,
): Promise<void> {
  const whole = "userIds" in change;
  const asked = idsOf(whole ? change.userIds : change.add);
  const dropped = idsOf(whole ? [] : change.remove);
  const current = new Set(
    (
      await tx
        .select({ userId: taskAssignees.userId })
        .from(taskAssignees)
        .where(eq(taskAssignees.taskId, task.taskId))
    ).map((row) => row.userId),
  );
  const wanted = whole ? asked : new Set([...current, ...asked]);
  for (const id of dropped) wanted.delete(id);
  if (wanted.size > MAX_ASSIGNEES) throw new Invalid("too_many", ["userIds"]);
  const added = [...wanted].filter((id) => !current.has(id));
  const removed = [...current].filter((id) => !wanted.has(id));
  // Toda la lista pedida, no solo las altas: quien perdió el acceso no sigue asignado por
  // quedarse en ella (se le quita omitiéndolo). Con `add`, los que se añaden.
  const needed = [...(whole ? wanted : asked)];
  const access = await loadReadAccess(tx, needed, [task.workspaceId]);
  if (!needed.every((userId) => access.reads(userId, task))) throw new NotFound("user");
  if (added.length === 0 && removed.length === 0) {
    throw new NothingChanged({ changed: !maySeeStored(actor) });
  }
  if (removed.length > 0) {
    await tx
      .delete(taskAssignees)
      .where(and(eq(taskAssignees.taskId, task.taskId), inArray(taskAssignees.userId, removed)));
  }
  if (added.length > 0) {
    await tx.insert(taskAssignees).values(added.map((userId) => ({ taskId: task.taskId, userId })));
    await watchTask(tx, task.taskId, added);
  }
  await emit({
    type: "task.assignees_changed",
    workspaceId: task.workspaceId,
    projectId: task.projectId,
    boardId: task.boardId,
    taskId: task.taskId,
    actor: eventActor(actor),
    payload: { title: task.title, added, removed },
  });
}
