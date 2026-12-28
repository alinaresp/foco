// Búsqueda (PRD §12): tareas y comentarios de un workspace que quien busca puede leer.
import { find } from "@foco/core";
import { z } from "zod";
import { readProcedure, router } from "../trpc";
import { given, id } from "./inputs";

export const searchRouter = router({
  find: readProcedure
    // Un texto que no vale lo dice el caso de uso, con su razón.
    .input(
      z.strictObject({ workspaceId: id, text: z.string().max(1000), linkableTo: id.optional() }),
    )
    .query(({ ctx, input }) => find(ctx.services.db, { actor: ctx.actor, ...given(input) })),
});
