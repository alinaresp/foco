// Definir un campo personalizado en un proyecto (PRD §8.1): owner y admin.
import type { Actor } from "../../auth/can";
import { customFieldDefs } from "../../db/schema/fields";
import { Conflict, Invalid } from "../../errors";
import { eventActor } from "../../events/actor";
import { fieldName, FIELDS_PER_PROJECT, fieldType, type FieldType } from "../../schemas/field";
import {
  checkOptions,
  fieldsOf,
  manageFieldsOf,
  optionNames,
  withUniqueFieldName,
} from "../../work/fields";
import { writeUseCase } from "../define";

export const createField = writeUseCase(
  "fields.create",
  async (
    { tx, emit },
    input: {
      actor: Actor;
      projectId: string;
      name: string;
      type: FieldType;
      /** Los nombres de las de una lista. */
      options?: string[];
    },
  ): Promise<{ fieldId: string }> => {
    const project = await manageFieldsOf(tx, input.actor, input.projectId);
    const name = fieldName.safeParse(input.name);
    if (!name.success) throw new Invalid("name_invalid", ["name"]);
    const type = fieldType.safeParse(input.type);
    if (!type.success) throw new Invalid("field_type_invalid", ["type"]);
    const options = optionNames(input.options ?? [], "option_invalid").map((option) => ({
      optionId: crypto.randomUUID(),
      name: option,
    }));
    if (type.data === "select") checkOptions(options);
    else if (options.length > 0) throw new Invalid("options_not_allowed", ["options"]);
    if ((await fieldsOf(tx, project.projectId)).length >= FIELDS_PER_PROJECT) {
      throw new Conflict("fields_limit");
    }
    const fieldId = await withUniqueFieldName(tx, async (savepoint) => {
      const [row] = await savepoint
        .insert(customFieldDefs)
        .values({
          workspaceId: project.workspaceId,
          projectId: project.projectId,
          name: name.data,
          type: type.data,
          options,
        })
        .returning({ id: customFieldDefs.id });
      return row!.id;
    });
    await emit({
      type: "field.created",
      workspaceId: project.workspaceId,
      projectId: project.projectId,
      actor: eventActor(input.actor),
      payload: { fieldId, name: name.data, type: type.data },
    });
    return { fieldId };
  },
);
