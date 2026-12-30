// Adjuntos sin publicar (PRD §8.1). Se suben y se descargan por su ruta (`../attachments.ts`) y se
// publican con su comentario; aquí solo se quitan antes.
import { removeAttachment } from "@foco/core";
import { z } from "zod";
import { router, sessionProcedure } from "../trpc";
import { id } from "./inputs";

export const attachmentsRouter = router({
  remove: sessionProcedure
    .input(z.strictObject({ attachmentId: id }))
    .mutation(({ ctx, input }) =>
      removeAttachment(ctx.services.db, { actor: ctx.actor, ...input }),
    ),
});
