import type { UseCaseExample } from "../../../test/events";
import { addField } from "../../../test/fields";
import type { setField } from "./set";

export const example: UseCaseExample<Parameters<typeof setField>[1]> = {
  input: async (world, db) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: world.workspaces.foc },
    taskId: world.work.tasks.portada.id,
    fieldId: (await addField(db, { projectId: world.resources.project })).fieldId,
    value: "Librería Sol",
  }),
  emits: ["task.field_changed"],
};
