// Dependencias entre tareas (PRD §8.1). Se leen con la tarea, en `tasks.get`.
// Con los dos scopes: lo que se contesta dice lo que ya hay.
import { addDependency, dependencyKind, removeDependency } from "@foco/core";
import { z } from "zod";
import { router, readWriteProcedure } from "../trpc";
import { given, id } from "./inputs";

const pair = z.strictObject({ taskId: id, otherTaskId: id });

export const dependenciesRouter = router({
  add: readWriteProcedure
    .input(pair.extend({ relation: dependencyKind }))
    .mutation(({ ctx, input }) =>
      addDependency(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  remove: readWriteProcedure
    .input(pair)
    .mutation(({ ctx, input }) =>
      removeDependency(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
});
