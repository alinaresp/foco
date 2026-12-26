// Reescribir un comentario propio (FLUJO §18): nadie edita el de otra persona, tampoco quien modera.
// El evento nombra solo a quien se menciona por primera vez, para no avisar dos veces.
import { eq, sql } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { resolveMentions } from "../../comments/mentions";
import { commentOf, parseBody } from "../../comments/resolve";
import { comments, mentions } from "../../db/schema/comments";
import { Forbidden, NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { writableTask } from "../../work/tasks";
import { NothingChanged, writeUseCase } from "../define";

export const updateComment = writeUseCase(
  "comments.update",
  async (
    { tx, emit },
    input: { actor: Actor; taskId: string; commentId: string; bodyMd: string },
  ): Promise<void> => {
    const { actor } = input;
    const bodyMd = parseBody(input.bodyMd);
    const task = await writableTask(tx, actor, input.taskId, { action: "task.comment" });
    const comment = await commentOf(tx, task.taskId, input.commentId);
    if (comment.deleted) throw new NotFound("comment");
    if (actor.via === "system" || comment.authorId !== actor.userId) {
      throw new Forbidden("comment", "comment.edit");
    }
    if (bodyMd === comment.bodyMd) throw new NothingChanged(undefined);
    await tx
      .update(comments)
      .set({ bodyMd, editedAt: sql`now()` })
      .where(eq(comments.id, comment.id));

    const before = await tx
      .delete(mentions)
      .where(eq(mentions.commentId, comment.id))
      .returning({ userId: mentions.userId });
    const known = new Set(before.map(({ userId }) => userId));
    const mentioned = await resolveMentions(tx, task, bodyMd);
    if (mentioned.length > 0) {
      await tx.insert(mentions).values(mentioned.map((one) => ({ commentId: comment.id, ...one })));
    }
    await emit({
      type: "comment.updated",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(actor),
      payload: {
        title: task.title,
        commentId: comment.id,
        parentId: comment.parentId,
        mentioned: mentioned.flatMap(({ userId }) => (known.has(userId) ? [] : [userId])),
      },
    });
  },
);
