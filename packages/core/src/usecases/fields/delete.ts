// Borrar un campo de un proyecto, con su valor en todas las tareas: owner y admin.
import { eq } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { customFieldDefs } from "../../db/schema/fields";
import { Conflict } from "../../errors";
import { eventActor } from "../../events/actor";
import { manageField } from "../../work/fields";
import { writeUseCase } from "../define";

export const deleteField = writeUseCase(
  "fields.delete",
  async ({ tx, emit }, input: { actor: Actor; fieldId: string; name: string }): Promise<void> => {
    const { project, field } = await manageField(tx, input.actor, input.fieldId);
    // Se borra el que se confirmó: con otro nombre, puede que ya no sea lo que creía quien lo borra.
    if (field.name !== input.name) throw new Conflict("field_renamed");
    await tx.delete(customFieldDefs).where(eq(customFieldDefs.id, field.fieldId));
    await emit({
      type: "field.deleted",
      workspaceId: project.workspaceId,
      projectId: project.projectId,
      actor: eventActor(input.actor),
      payload: { fieldId: field.fieldId, name: field.name },
    });
  },
);
