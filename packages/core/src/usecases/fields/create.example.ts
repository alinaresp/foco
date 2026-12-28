import type { UseCaseExample } from "../../../test/events";
import type { createField } from "./create";

export const example: UseCaseExample<Parameters<typeof createField>[1]> = {
  input: (world) => ({
    actor: { via: "session", userId: world.people.admin, activeWorkspaceId: world.workspaces.foc },
    projectId: world.resources.project,
    name: "Cliente",
    type: "text",
  }),
  emits: ["field.created"],
};
