// Comentarios de una tarea (PRD §8.1, FLUJO §18). Un token los lista y los crea (PRD §16); editar y
// borrar, solo con sesión.
import { createComment, deleteComment, listComments, updateComment } from "@foco/core";
import { MAX_ATTACHMENTS } from "@foco/core/attachment-forms";
import { z } from "zod";
import { readProcedure, router, sessionProcedure, writeProcedure } from "../trpc";
import { given, id, markdownInput } from "./inputs";

const task = z.strictObject({ taskId: id });
const comment = task.extend({ commentId: id });

export const commentsRouter = router({
  list: readProcedure
    .input(
      task.extend({
        cursor: id.nullish(),
        // Lo añade el cliente de tRPC a toda lista por páginas; aquí solo se avanza.
        direction: z.literal("forward").optional(),
      }),
    )
    .query(({ ctx, input: { taskId, cursor } }) =>
      listComments(ctx.services.db, { actor: ctx.actor, taskId, before: cursor ?? null }),
    ),
  create: writeProcedure
    .input(
      task.extend({
        bodyMd: markdownInput,
        replyTo: id.nullable().optional(),
        attachmentIds: z.array(id).max(MAX_ATTACHMENTS).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      createComment(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  update: sessionProcedure
    .input(
      comment.extend({
        bodyMd: markdownInput,
        expected: z.strictObject({ bodyMd: markdownInput }).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      updateComment(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  delete: sessionProcedure
    .input(comment)
    .mutation(({ ctx, input }) =>
      deleteComment(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
});
