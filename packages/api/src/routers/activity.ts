// Bitácora (PRD §15, FLUJO §21) de un workspace, un proyecto o una tarea, por páginas hacia atrás. Con un
// token solo se lee la de una tarea (`foco task show --activity`).
import { projectActivity, taskActivity, workspaceActivity } from "@foco/core";
import { z } from "zod";
import { readProcedure, router, sessionProcedure } from "../trpc";
import { id } from "./inputs";

const page = z.strictObject({
  cursor: id.nullish(),
  // Lo añade el cliente de tRPC a toda lista por páginas; aquí solo se avanza.
  direction: z.literal("forward").optional(),
});

export const activityRouter = router({
  workspace: sessionProcedure
    .input(page.extend({ workspaceId: id }))
    .query(({ ctx, input: { workspaceId, cursor } }) =>
      workspaceActivity(ctx.services.db, { actor: ctx.actor, workspaceId, before: cursor ?? null }),
    ),
  project: sessionProcedure
    .input(page.extend({ projectId: id }))
    .query(({ ctx, input: { projectId, cursor } }) =>
      projectActivity(ctx.services.db, { actor: ctx.actor, projectId, before: cursor ?? null }),
    ),
  task: readProcedure
    .input(page.extend({ taskId: id }))
    .query(({ ctx, input: { taskId, cursor } }) =>
      taskActivity(ctx.services.db, { actor: ctx.actor, taskId, before: cursor ?? null }),
    ),
});
