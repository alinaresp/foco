import { addComment } from "../../../test/comments";
import type { UseCaseExample } from "../../../test/events";
import type { updateComment } from "./update";

export const example: UseCaseExample<Parameters<typeof updateComment>[1]> = {
  input: async (world, db) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: world.workspaces.foc },
    taskId: world.work.tasks.portada.id,
    commentId: await addComment(db, {
      taskId: world.work.tasks.portada.id,
      authorId: world.people.member,
    }),
    bodyMd: "Mejor así",
  }),
  emits: ["comment.updated"],
};
