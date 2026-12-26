import { addComment } from "../../../test/comments";
import type { UseCaseExample } from "../../../test/events";
import type { deleteComment } from "./delete";

export const example: UseCaseExample<Parameters<typeof deleteComment>[1]> = {
  input: async (world, db) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: world.workspaces.foc },
    taskId: world.work.tasks.portada.id,
    commentId: await addComment(db, {
      taskId: world.work.tasks.portada.id,
      authorId: world.people.member,
    }),
  }),
  emits: ["comment.deleted"],
};
