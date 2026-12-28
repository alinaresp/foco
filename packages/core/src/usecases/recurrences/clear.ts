// Dejar de repetir una tarea: ella se queda, y no se crean más.
import { eq } from "drizzle-orm";
import { type Actor, authorize } from "../../auth/can";
import { recurrences } from "../../db/schema/recurrences";
import { eventActor } from "../../events/actor";
import { writableTask } from "../../work/tasks";
import { NothingChanged, writeUseCase } from "../define";

export const clearRecurrence = writeUseCase(
  "recurrences.clear",
  async ({ tx, emit }, input: { actor: Actor; taskId: string }): Promise<void> => {
    const task = await writableTask(tx, input.actor, input.taskId);
    await authorize(tx, input.actor, "project.write", task);
    const removed = await tx
      .delete(recurrences)
      .where(eq(recurrences.taskId, task.taskId))
      .returning({ id: recurrences.id });
    if (removed.length === 0) throw new NothingChanged(undefined);
    await emit({
      type: "task.recurrence_cleared",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(input.actor),
      payload: { title: task.title },
    });
  },
);
