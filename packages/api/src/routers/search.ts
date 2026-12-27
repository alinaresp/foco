// Búsqueda (PRD §12): tareas y comentarios de un workspace que quien busca puede leer. Solo con
// sesión: el CLI y el MCP la tendrán en F4 (TRD §10).
import { find } from "@foco/core";
import { z } from "zod";
import { router, sessionProcedure } from "../trpc";
import { given, id } from "./inputs";

export const searchRouter = router({
  find: sessionProcedure
    // Un texto que no vale lo dice el caso de uso, con su razón.
    .input(
      z.strictObject({ workspaceId: id, text: z.string().max(1000), linkableTo: id.optional() }),
    )
    .query(({ ctx, input }) => find(ctx.services.db, { actor: ctx.actor, ...given(input) })),
});
