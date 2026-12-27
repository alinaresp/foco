// Cambiar el nombre de un campo o las opciones de una lista: owner y admin. El tipo no cambia, porque
// los valores guardados dejarían de valer. Las opciones se piden una a una y no como lista entera: dos
// personas que añaden cada una la suya no se pisan. Quitar una borra ese valor en todas las tareas,
// también en las que se fueron a otro proyecto y lo conservan.
import { and, eq, inArray } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { customFieldDefs, customFieldValues } from "../../db/schema/fields";
import { Conflict, Invalid, NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { fieldName, type FieldOption } from "../../schemas/field";
import {
  checkOptions,
  manageField,
  newOptions,
  optionNames,
  storedValue,
  withUniqueFieldName,
} from "../../work/fields";
import { NothingChanged, writeUseCase } from "../define";

export const updateField = writeUseCase(
  "fields.update",
  async (
    { tx, emit },
    input: {
      actor: Actor;
      fieldId: string;
      name?: string;
      addOptions?: string[];
      renameOptions?: FieldOption[];
      /** Con el nombre que se confirmó. */
      removeOptions?: FieldOption[];
    },
  ): Promise<{ changed: boolean }> => {
    const { project, field } = await manageField(tx, input.actor, input.fieldId);
    const name = fieldName.safeParse(input.name ?? field.name);
    if (!name.success) throw new Invalid("name_invalid", ["name"]);
    const added = optionNames(input.addOptions ?? [], "option_invalid");
    const renamed = input.renameOptions ?? [];
    const newNames = optionNames(
      renamed.map((option) => option.name),
      "option_invalid",
    );
    const removed = new Set((input.removeOptions ?? []).map((option) => option.optionId));
    const touchesOptions = added.length + renamed.length + removed.size > 0;
    if (touchesOptions && field.type !== "select") {
      throw new Invalid("options_not_allowed", ["options"]);
    }
    const known = new Set(field.options.map(({ optionId }) => optionId));
    for (const optionId of [...removed, ...renamed.map((option) => option.optionId)]) {
      if (!known.has(optionId)) throw new NotFound("option");
    }
    const names = new Map(field.options.map((option) => [option.optionId, option.name]));
    if ((input.removeOptions ?? []).some(({ optionId, name }) => names.get(optionId) !== name)) {
      throw new Conflict("field_renamed");
    }
    const renames = new Map(renamed.map(({ optionId }, i) => [optionId, newNames[i]!]));
    const options = [
      ...field.options
        .filter(({ optionId }) => !removed.has(optionId))
        .map((option) => ({ ...option, name: renames.get(option.optionId) ?? option.name })),
      ...(await newOptions(tx, added)),
    ];
    if (touchesOptions) checkOptions(options);
    const optionsChanged =
      options.length !== field.options.length ||
      options.some(
        (option, i) =>
          option.optionId !== field.options[i]!.optionId || option.name !== field.options[i]!.name,
      );
    if (name.data === field.name && !optionsChanged) throw new NothingChanged({ changed: false });

    await withUniqueFieldName(tx, (savepoint) =>
      savepoint
        .update(customFieldDefs)
        .set({ name: name.data, options })
        .where(eq(customFieldDefs.id, field.fieldId)),
    );
    if (removed.size > 0) {
      await tx.delete(customFieldValues).where(
        and(
          eq(customFieldValues.fieldId, field.fieldId),
          inArray(
            storedValue,
            [...removed].map((optionId) => JSON.stringify(optionId)),
          ),
        ),
      );
    }
    await emit({
      type: "field.updated",
      workspaceId: project.workspaceId,
      projectId: project.projectId,
      actor: eventActor(input.actor),
      payload: {
        fieldId: field.fieldId,
        name: name.data,
        ...(optionsChanged ? { optionsChanged: true as const } : {}),
      },
    });
    return { changed: true };
  },
);
