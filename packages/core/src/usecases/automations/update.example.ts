import { addAutomation } from "../../../test/automations";
import type { UseCaseExample } from "../../../test/events";
import type { updateAutomation } from "./update";

export const example: UseCaseExample<Parameters<typeof updateAutomation>[1]> = {
  input: async (world, db) => ({
    actor: { via: "session", userId: world.people.admin, activeWorkspaceId: world.workspaces.foc },
    automationId: await addAutomation(db, {
      projectId: world.resources.project,
      createdBy: world.people.owner,
      rule: {
        trigger: { type: "task_created" },
        conditions: [],
        actions: [{ type: "comment", template: "Hola" }],
      },
    }),
    enabled: false,
  }),
  emits: ["automation.updated"],
};
