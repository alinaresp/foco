import { addAttachment } from "../../../test/attachments";
import type { UseCaseExample } from "../../../test/events";
import type { removeAttachment } from "./remove";

export const example: UseCaseExample<Parameters<typeof removeAttachment>[1]> = {
  input: async (world, db) => {
    const { member } = world.people;
    const { id } = await addAttachment(db, {
      workspaceId: world.workspaces.foc,
      taskId: world.work.tasks.portada.id,
      uploadedBy: member,
    });
    return {
      actor: { via: "session", userId: member, activeWorkspaceId: world.workspaces.foc },
      attachmentId: id,
    };
  },
  emits: ["attachment.removed"],
};
