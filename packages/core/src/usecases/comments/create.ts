// Comentar una tarea o responder a un comentario suyo (PRD §7.2, FLUJO §18): quien tiene
// `task.comment`. Las respuestas son de un nivel: responder a una respuesta sigue el mismo hilo.
import { count, eq } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { publishAttachments } from "../../attachments/publish";
import { resolveMentions } from "../../comments/mentions";
import { authorOf, commentOf, parseBody } from "../../comments/resolve";
import { comments, mentions } from "../../db/schema/comments";
import { Conflict, Forbidden } from "../../errors";
import { eventActor } from "../../events/actor";
import { MAX_REPLIES_PER_COMMENT } from "../../work/task-limits";
import { writableTask } from "../../work/tasks";
import { watchTask } from "../../work/watchers";
import { writeUseCase } from "../define";

export const createComment = writeUseCase(
  "comments.create",
  async (
    { tx, emit },
    input: {
      actor: Actor;
      taskId: string;
      bodyMd: string;
      replyTo?: string | null;
      /** Archivos que la misma persona subió a esta tarea y aún no ha publicado. */
      attachmentIds?: readonly string[];
      /** Donde se buscan las menciones, si no es en el texto: el de una regla lleva dentro títulos de
       * otras personas. */
      mentionsFrom?: string;
    },
  ): Promise<{ commentId: string }> => {
    // Actúa con los permisos de quien creó la regla, que no aparece como autor (DP-26).
    const automated = input.actor.via === "automation";
    const authorId = automated ? null : authorOf(input.actor);
    const bodyMd = parseBody(input.bodyMd);
    const task = await writableTask(tx, input.actor, input.taskId, { action: "task.comment" });
    const attachmentIds = input.attachmentIds ?? [];
    // Los tokens no suben archivos: tampoco publican los que se subieron en la web.
    if (attachmentIds.length > 0 && input.actor.via !== "session") {
      throw new Forbidden("attachment", "attachment.publish");
    }

    let parentId: string | null = null;
    if (input.replyTo !== undefined && input.replyTo !== null) {
      const target = await commentOf(tx, task.taskId, input.replyTo);
      parentId = target.parentId ?? target.id;
      const [replies] = await tx
        .select({ n: count() })
        .from(comments)
        .where(eq(comments.parentId, parentId));
      if (replies!.n >= MAX_REPLIES_PER_COMMENT) throw new Conflict("too_many_replies");
    }
    const [row] = await tx
      .insert(comments)
      .values({ taskId: task.taskId, parentId, authorId, automated, bodyMd })
      .returning({ id: comments.id });
    const commentId = row!.id;
    if (authorId !== null) {
      await publishAttachments(tx, {
        ids: attachmentIds,
        taskId: task.taskId,
        commentId,
        authorId,
      });
    }
    const { added: mentioned } = await resolveMentions(tx, task, input.mentionsFrom ?? bodyMd);
    if (mentioned.length > 0) {
      await tx.insert(mentions).values(mentioned.map((one) => ({ commentId, ...one })));
    }
    if (authorId !== null) await watchTask(tx, task.taskId, [authorId]);
    await emit({
      type: "comment.created",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(input.actor),
      payload: {
        title: task.title,
        commentId,
        parentId,
        mentioned: mentioned.map(({ userId }) => userId),
      },
    });
    return { commentId };
  },
);
