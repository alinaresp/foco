import type { UseCaseExample } from "../../../test/events";
import type { createAutomation } from "./create";

export const example: UseCaseExample<Parameters<typeof createAutomation>[1]> = {
  input: (world) => ({
    actor: { via: "session", userId: world.people.admin, activeWorkspaceId: world.workspaces.foc },
    projectId: world.resources.project,
    name: "Avisar al crear",
    rule: {
      trigger: { type: "task_created" },
      conditions: [],
      actions: [{ type: "notify", userIds: [], assignees: true }],
    },
  }),
  emits: ["automation.created"],
};
