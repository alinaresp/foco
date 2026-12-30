// Observar una tarea o dejar de hacerlo (PRD §8.1): cada cual por sí, con poder leerla. Dejar de
// observar vale también en la papelera o en un proyecto archivado; empezar, no.
import { and, eq } from "drizzle-orm";
import { type Actor, authorize } from "../../auth/can";
import { taskWatchers } from "../../db/schema/comments";
import { Conflict, Forbidden } from "../../errors";
import { eventActor } from "../../events/actor";
import { resolveProject } from "../../work/resolve";
import { resolveTask } from "../../work/tasks";
import { NothingChanged, writeUseCase } from "../define";

export const setWatching = writeUseCase(
  "tasks.watch",
  async (
    { tx, emit },
    input: { actor: Actor; taskId: string; watching: boolean },
  ): Promise<void> => {
    const { actor, watching } = input;
    if (actor.via !== "session") throw new Forbidden("task", "task.watch");
    const found = await resolveTask(tx, input.taskId, undefined, actor);
    await authorize(tx, actor, "task.read", found);
    // Bloqueada no se transfiere: se comprueba donde está ahora, no donde estaba.
    const task = await resolveTask(tx, found.taskId, "share");
    await authorize(tx, actor, "task.read", task);
    if (watching) {
      if (task.trashed) throw new Conflict("task_trashed");
      const { archived } = await resolveProject(tx, task.projectId);
      if (archived) throw new Conflict("project_archived");
    }
    const row = { taskId: task.taskId, userId: actor.userId };
    const changed = watching
      ? await tx
          .insert(taskWatchers)
          .values(row)
          .onConflictDoNothing()
          .returning({ userId: taskWatchers.userId })
      : await tx
          .delete(taskWatchers)
          .where(and(eq(taskWatchers.taskId, row.taskId), eq(taskWatchers.userId, row.userId)))
          .returning({ userId: taskWatchers.userId });
    if (changed.length === 0) throw new NothingChanged(undefined);
    await emit({
      type: "task.watching_changed",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(actor),
      payload: { title: task.title, userId: actor.userId, watching },
    });
  },
);
