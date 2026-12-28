import type { UseCaseExample } from "../../../test/events";
import type { removeDependency } from "./remove";
import { taskDependencies } from "../../db/schema/dependencies";

export const example: UseCaseExample<Parameters<typeof removeDependency>[1]> = {
  input: async (world, db) => {
    const { portada, texto } = world.work.tasks;
    await db.insert(taskDependencies).values({
      fromTaskId: portada.id,
      toTaskId: texto.id,
      workspaceId: world.workspaces.foc,
      type: "blocks",
    });
    return {
      actor: {
        via: "session",
        userId: world.people.member,
        activeWorkspaceId: world.workspaces.foc,
      },
      taskId: portada.id,
      otherTaskId: texto.id,
    };
  },
  emits: ["task.dependency_removed", "task.dependency_removed"],
};
