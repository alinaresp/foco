import type { UseCaseExample } from "../../../test/events";
import { addField } from "../../../test/fields";
import type { deleteField } from "./delete";

export const example: UseCaseExample<Parameters<typeof deleteField>[1]> = {
  input: async (world, db) => ({
    actor: { via: "session", userId: world.people.admin, activeWorkspaceId: world.workspaces.foc },
    fieldId: (await addField(db, { projectId: world.resources.project })).fieldId,
  }),
  emits: ["field.deleted"],
};
