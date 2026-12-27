// Campos personalizados (PRD §8.1): definirlos en un proyecto, solo con sesión, y su valor en una tarea.
import { createField, deleteField, fieldType, listFields, setField, updateField } from "@foco/core";
import { z } from "zod";
import { readProcedure, router, sessionProcedure, writeProcedure } from "../trpc";
import { given, id, lineInput, shortText } from "./inputs";

const field = z.strictObject({ fieldId: id });
/** Más de las que admite un campo: el límite y su razón los pone `core`. */
const several = <T extends z.ZodType>(item: T) => z.array(item).max(100);

export const fieldsRouter = router({
  list: readProcedure
    .input(z.strictObject({ projectId: id }))
    .query(({ ctx, input }) => listFields(ctx.services.db, { actor: ctx.actor, ...given(input) })),
  create: sessionProcedure
    .input(
      z.strictObject({
        projectId: id,
        name: shortText,
        type: fieldType,
        options: several(shortText).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      createField(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  update: sessionProcedure
    .input(
      field.extend({
        name: shortText.optional(),
        addOptions: several(shortText).optional(),
        renameOptions: several(z.strictObject({ optionId: id, name: shortText })).optional(),
        removeOptions: several(z.strictObject({ optionId: id, name: shortText })).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      updateField(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  delete: sessionProcedure
    .input(field.extend({ name: shortText }))
    .mutation(({ ctx, input }) =>
      deleteField(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
  set: writeProcedure
    .input(
      field.extend({
        taskId: id,
        value: z.union([lineInput, z.number(), z.boolean()]).nullable(),
      }),
    )
    .mutation(({ ctx, input }) => setField(ctx.services.db, { actor: ctx.actor, ...given(input) })),
});
