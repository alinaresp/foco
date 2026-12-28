import { addAutomation } from "../../../test/automations";
import type { UseCaseExample } from "../../../test/events";
import type { deleteAutomation } from "./delete";

export const example: UseCaseExample<Parameters<typeof deleteAutomation>[1]> = {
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
  }),
  emits: ["automation.deleted"],
};
