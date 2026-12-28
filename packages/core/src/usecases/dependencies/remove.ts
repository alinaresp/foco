// Quitar la relación entre dos tareas, sea cual sea: quien puede escribir en las dos.
import type { Actor } from "../../auth/can";
import { taskDependencies } from "../../db/schema/dependencies";
import { NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { betweenTasks, dependencyPair, viewFrom } from "../../work/dependencies";
import { writeUseCase } from "../define";

export const removeDependency = writeUseCase(
  "dependencies.remove",
  async (
    { tx, emit },
    input: { actor: Actor; taskId: string; otherTaskId: string },
  ): Promise<void> => {
    const { task, other } = await dependencyPair(tx, input.actor, input);
    const [removed] = await tx
      .delete(taskDependencies)
      .where(betweenTasks(task.taskId, other.taskId))
      .returning({ fromTaskId: taskDependencies.fromTaskId, type: taskDependencies.type });
    if (removed === undefined) throw new NotFound("dependency");
    for (const [one, two] of [
      [task, other],
      [other, task],
    ] as const) {
      await emit({
        type: "task.dependency_removed",
        workspaceId: one.workspaceId,
        projectId: one.projectId,
        boardId: one.boardId,
        taskId: one.taskId,
        actor: eventActor(input.actor),
        payload: {
          title: one.title,
          relation: viewFrom(one.taskId, removed),
          otherTaskId: two.taskId,
        },
      });
    }
  },
);
