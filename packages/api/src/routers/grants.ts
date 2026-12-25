// Accesos de guests a un proyecto o una tarea (PRD §6.4, FLUJO §17): verlos y revocarlos. Darlos es
// `invitations.create` con un grant: quien aún no es guest recibe una invitación.
import { listAccess, listShared, revokeGrant } from "@foco/core";
import { z } from "zod";
import { freshSessionProcedure, router, sessionProcedure } from "../trpc";
import { id } from "./inputs";

const resource = z.strictObject({ resourceType: z.string().max(16), resourceId: id });

export const grantsRouter = router({
  list: freshSessionProcedure
    .input(resource)
    .query(({ ctx, input }) => listAccess(ctx.services.db, { actor: ctx.actor, ...input })),

  /** Lo que le han compartido a quien pregunta, en todos sus workspaces. */
  shared: sessionProcedure.query(({ ctx }) => listShared(ctx.services.db, { actor: ctx.actor })),

  revoke: freshSessionProcedure
    .input(resource.extend({ userId: id }))
    .mutation(({ ctx, input }) => revokeGrant(ctx.services.db, { actor: ctx.actor, ...input })),
});
