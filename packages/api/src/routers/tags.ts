// Tags del workspace (PRD §8.1): crear, renombrar y, solo con sesión, borrar. Ponerlos y quitarlos va por `tasks`.
import { createTag, deleteTag, renameTag, tagUsage } from "@foco/core";
import { z } from "zod";
import { freshSessionProcedure, router, sessionProcedure, writeProcedure } from "../trpc";
import { given, id, shortText } from "./inputs";

export const tagsRouter = router({
  create: writeProcedure
    .input(z.strictObject({ workspaceId: id, name: shortText }))
    .mutation(({ ctx, input }) =>
      createTag(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  rename: writeProcedure
    .input(z.strictObject({ tagId: id, name: shortText }))
    .mutation(({ ctx, input }) =>
      renameTag(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  usage: sessionProcedure
    .input(z.strictObject({ tagId: id }))
    .query(({ ctx, input }) => tagUsage(ctx.services.db, { actor: ctx.actor, ...given(input) })),
  // Se va de todo el workspace y no vuelve: la sesión, de la base.
  delete: freshSessionProcedure
    .input(z.strictObject({ tagId: id, name: shortText, tasks: z.int().min(0) }))
    .mutation(({ ctx, input }) =>
      deleteTag(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
});
