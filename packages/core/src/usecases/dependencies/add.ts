// Unir dos tareas (PRD §8.1): una bloquea a la otra, están relacionadas o una duplica a la otra. Una sola
// relación entre dos tareas; `blocks` no admite ciclos (deps.cycle-detection-property).
import { count, eq, or } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { taskDependencies } from "../../db/schema/dependencies";
import { Conflict } from "../../errors";
import { eventActor } from "../../events/actor";
import { DEPENDENCIES_PER_TASK, type DependencyKind } from "../../schemas/dependency";
import {
  betweenTasks,
  closesCycle,
  dependencyPair,
  storedDirection,
  viewFrom,
} from "../../work/dependencies";
import { NothingChanged, writeUseCase } from "../define";

export const addDependency = writeUseCase(
  "dependencies.add",
  async (
    { tx, emit },
    input: { actor: Actor; taskId: string; otherTaskId: string; relation: DependencyKind },
  ): Promise<void> => {
    const { task, other } = await dependencyPair(tx, input.actor, input);
    const wanted = storedDirection(input.relation, task.taskId, other.taskId);

    const [existing] = await tx
      .select({ fromTaskId: taskDependencies.fromTaskId, type: taskDependencies.type })
      .from(taskDependencies)
      .where(betweenTasks(task.taskId, other.taskId));
    if (existing !== undefined) {
      const same = viewFrom(task.taskId, existing) === viewFrom(task.taskId, wanted);
      if (same) throw new NothingChanged(undefined);
      throw new Conflict("dependency_exists");
    }
    for (const { taskId } of [task, other]) {
      const [used] = await tx
        .select({ n: count() })
        .from(taskDependencies)
        .where(or(eq(taskDependencies.fromTaskId, taskId), eq(taskDependencies.toTaskId, taskId)));
      if (used!.n >= DEPENDENCIES_PER_TASK) throw new Conflict("dependencies_limit");
    }
    if (wanted.type === "blocks" && (await closesCycle(tx, wanted.fromTaskId, wanted.toTaskId))) {
      throw new Conflict("dependency_cycle");
    }
    await tx.insert(taskDependencies).values({ ...wanted, workspaceId: task.workspaceId });
    // Una por tarea: cada una la muestra en la suya.
    for (const [one, two] of [
      [task, other],
      [other, task],
    ] as const) {
      await emit({
        type: "task.dependency_added",
        workspaceId: one.workspaceId,
        projectId: one.projectId,
        boardId: one.boardId,
        taskId: one.taskId,
        actor: eventActor(input.actor),
        payload: {
          title: one.title,
          relation: viewFrom(one.taskId, wanted),
          otherTaskId: two.taskId,
        },
      });
    }
  },
);
