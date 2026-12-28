// Automatizaciones (PRD §13): solo con sesión. Ningún token las lee ni las cambia (DP-16).
import {
  type AutomationRule,
  automationOptions,
  createAutomation,
  deleteAutomation,
  listAutomationRuns,
  listAutomations,
  updateAutomation,
} from "@foco/core";
import { z } from "zod";
import { freshSessionProcedure, router, sessionProcedure } from "../trpc";
import { given, id, shortText, workspaceRef } from "./inputs";

const automation = z.strictObject({ automationId: id });
/** Qué vale como regla lo decide `core`, que responde con su razón. */
const rule = z.custom<AutomationRule>((value) => typeof value === "object" && value !== null);

export const automationsRouter = router({
  list: sessionProcedure
    .input(workspaceRef)
    .query(({ ctx, input }) => listAutomations(ctx.services.db, { actor: ctx.actor, ...input })),
  options: sessionProcedure
    .input(z.strictObject({ projectId: id }))
    .query(({ ctx, input }) => automationOptions(ctx.services.db, { actor: ctx.actor, ...input })),
  runs: sessionProcedure
    .input(
      automation.extend({
        cursor: id.nullish(),
        // Lo añade el cliente de tRPC a toda lista por páginas; aquí solo se avanza.
        direction: z.literal("forward").optional(),
      }),
    )
    .query(({ ctx, input: { automationId, cursor } }) =>
      listAutomationRuns(ctx.services.db, {
        actor: ctx.actor,
        automationId,
        before: cursor ?? null,
      }),
    ),
  create: freshSessionProcedure
    .input(z.strictObject({ projectId: id, name: shortText, rule }))
    .mutation(({ ctx, input }) =>
      createAutomation(ctx.services.db, { actor: ctx.actor, ...input }),
    ),
  update: freshSessionProcedure
    .input(
      automation.extend({
        name: shortText.optional(),
        rule: rule.optional(),
        enabled: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      updateAutomation(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  delete: freshSessionProcedure
    .input(automation)
    .mutation(({ ctx, input }) =>
      deleteAutomation(ctx.services.db, { actor: ctx.actor, ...input }),
    ),
});
