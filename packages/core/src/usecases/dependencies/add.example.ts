import type { UseCaseExample } from "../../../test/events";
import type { addDependency } from "./add";

export const example: UseCaseExample<Parameters<typeof addDependency>[1]> = {
  input: (world) => {
    const { portada, texto } = world.work.tasks;
    return {
      actor: {
        via: "session",
        userId: world.people.member,
        activeWorkspaceId: world.workspaces.foc,
      },
      taskId: portada.id,
      otherTaskId: texto.id,
      relation: "blocks",
    };
  },
  emits: ["task.dependency_added", "task.dependency_added"],
};
