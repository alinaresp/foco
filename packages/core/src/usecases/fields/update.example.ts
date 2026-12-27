import type { UseCaseExample } from "../../../test/events";
import { addField } from "../../../test/fields";
import type { updateField } from "./update";

export const example: UseCaseExample<Parameters<typeof updateField>[1]> = {
  input: async (world, db) => ({
    actor: { via: "session", userId: world.people.admin, activeWorkspaceId: world.workspaces.foc },
    fieldId: (await addField(db, { projectId: world.resources.project })).fieldId,
    name: "Cliente final",
  }),
  emits: ["field.updated"],
};
