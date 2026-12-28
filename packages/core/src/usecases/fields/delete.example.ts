import type { UseCaseExample } from "../../../test/events";
import { addField } from "../../../test/fields";
import type { deleteField } from "./delete";

export const example: UseCaseExample<Parameters<typeof deleteField>[1]> = {
  input: async (world, db) => {
    const { fieldId, name } = await addField(db, { projectId: world.resources.project });
    return {
      actor: {
        via: "session",
        userId: world.people.admin,
        activeWorkspaceId: world.workspaces.foc,
      },
      fieldId,
      name,
    };
  },
  emits: ["field.deleted"],
};
