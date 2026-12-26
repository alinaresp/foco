// Comentarios de una tarea (PRD §7.2, FLUJO §18). Un token los lista y los crea (PRD §16); editar y
// borrar, solo con sesión.
import { createComment, deleteComment, listComments, updateComment } from "@foco/core";
import { z } from "zod";
import { readProcedure, router, sessionProcedure, writeProcedure } from "../trpc";
import { given, id, markdownInput } from "./inputs";

const task = z.strictObject({ taskId: id });
const comment = task.extend({ commentId: id });

export const commentsRouter = router({
  list: readProcedure
    .input(task.extend({ before: id.nullable().optional() }))
    .query(({ ctx, input }) =>
      listComments(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  create: writeProcedure
    .input(task.extend({ bodyMd: markdownInput, replyTo: id.nullable().optional() }))
    .mutation(({ ctx, input }) =>
      createComment(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  update: sessionProcedure
    .input(comment.extend({ bodyMd: markdownInput }))
    .mutation(({ ctx, input }) =>
      updateComment(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  delete: sessionProcedure
    .input(comment)
    .mutation(({ ctx, input }) =>
      deleteComment(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
});
