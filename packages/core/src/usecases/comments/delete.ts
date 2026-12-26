// Borrar un comentario: el propio, o cualquiera si se modera (owner y admin, con sesión). Uno con
// respuestas deja su hueco sin texto ni autor, para no llevarse lo que escribieron otros; el hueco se va
// con la última.
import { count, eq, sql } from "drizzle-orm";
import { type Actor, authorize } from "../../auth/can";
import { commentOf } from "../../comments/resolve";
import type { Tx } from "../../db/client";
import { attachments } from "../../db/schema/attachments";
import { comments, mentions } from "../../db/schema/comments";
import { NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { writableTask } from "../../work/tasks";
import { writeUseCase } from "../define";

async function repliesOf(tx: Tx, commentId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(comments)
    .where(eq(comments.parentId, commentId));
  return row!.n;
}

export const deleteComment = writeUseCase(
  "comments.delete",
  async (
    { tx, emit },
    input: { actor: Actor; taskId: string; commentId: string },
  ): Promise<void> => {
    const { actor } = input;
    const task = await writableTask(tx, actor, input.taskId, { action: "task.comment" });
    const comment = await commentOf(tx, task.taskId, input.commentId);
    if (comment.deleted) throw new NotFound("comment");
    if (actor.via === "system" || comment.authorId !== actor.userId) {
      await authorize(tx, actor, "comment.moderate", task);
    }
    if ((await repliesOf(tx, comment.id)) > 0) {
      await tx
        .update(comments)
        .set({ bodyMd: "", authorId: null, editedAt: null, deletedAt: sql`now()` })
        .where(eq(comments.id, comment.id));
      await tx.delete(mentions).where(eq(mentions.commentId, comment.id));
      await tx.delete(attachments).where(eq(attachments.commentId, comment.id));
    } else {
      await tx.delete(comments).where(eq(comments.id, comment.id));
      if (comment.parentId !== null) {
        const parent = await commentOf(tx, task.taskId, comment.parentId);
        if (parent.deleted && (await repliesOf(tx, parent.id)) === 0) {
          await tx.delete(comments).where(eq(comments.id, parent.id));
        }
      }
    }
    await emit({
      type: "comment.deleted",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(actor),
      payload: { title: task.title, commentId: comment.id, parentId: comment.parentId },
    });
  },
);
