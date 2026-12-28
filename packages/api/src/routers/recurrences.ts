// Tareas que se repiten (PRD §13). Cada cuánto se lee con la tarea, en `tasks.get`.
// Con los dos scopes: que una regla no dé ninguna fecha dice algo de la que tiene la tarea.
import { clearRecurrence, setRecurrence } from "@foco/core";
import { RECURRENCE_MODES } from "@foco/core/recurrence-forms";
import { z } from "zod";
import { readWriteProcedure, router } from "../trpc";
import { id } from "./inputs";

export const recurrencesRouter = router({
  set: readWriteProcedure
    .input(
      z.strictObject({
        taskId: id,
        rrule: z.string(),
        mode: z.enum(RECURRENCE_MODES),
        seriesId: id.nullable(),
      }),
    )
    .mutation(({ ctx, input }) => setRecurrence(ctx.services.db, { actor: ctx.actor, ...input })),
  clear: readWriteProcedure
    .input(z.strictObject({ taskId: id, seriesId: id }))
    .mutation(({ ctx, input }) => clearRecurrence(ctx.services.db, { actor: ctx.actor, ...input })),
});
