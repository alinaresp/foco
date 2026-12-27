// Poner o quitar (`null`) el valor de un campo en una tarea: quien tiene `task.write`. Un campo de otro
// proyecto no existe, tampoco el de uno por el que la tarea pasó (fields.type-tampering). No dice si
// el valor ya era ese: un token que solo escribe lo averiguaría probando.
import { and, eq } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { customFieldValues } from "../../db/schema/fields";
import { Invalid, NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { type FieldValue, fieldValue } from "../../schemas/field";
import { uuidOrNull } from "../../schemas/id";
import { fieldsOf, storedValue } from "../../work/fields";
import { writableTask } from "../../work/tasks";
import { NothingChanged, writeUseCase } from "../define";

export const setField = writeUseCase(
  "fields.set",
  async (
    { tx, emit },
    input: { actor: Actor; taskId: string; fieldId: string; value: FieldValue | null },
  ): Promise<void> => {
    // Con el proyecto en `FOR SHARE`: sus campos no cambian hasta que esto confirme.
    const task = await writableTask(tx, input.actor, input.taskId);
    const fieldId = uuidOrNull(input.fieldId);
    const field = (await fieldsOf(tx, task.projectId)).find((def) => def.fieldId === fieldId);
    if (field === undefined) throw new NotFound("field");

    const here = and(
      eq(customFieldValues.taskId, task.taskId),
      eq(customFieldValues.fieldId, field.fieldId),
    );
    const [current] = await tx.select({ value: storedValue }).from(customFieldValues).where(here);
    if (input.value === null) {
      if (current === undefined) throw new NothingChanged(undefined);
      await tx.delete(customFieldValues).where(here);
    } else {
      const value = fieldValue(field.type, field.options).safeParse(input.value);
      if (!value.success) throw new Invalid("field_value_invalid", ["value"]);
      if (current?.value === value.data) throw new NothingChanged(undefined);
      await tx
        .insert(customFieldValues)
        .values({
          taskId: task.taskId,
          fieldId: field.fieldId,
          workspaceId: task.workspaceId,
          type: field.type,
          value: value.data,
        })
        .onConflictDoUpdate({
          target: [customFieldValues.taskId, customFieldValues.fieldId],
          set: { value: value.data },
        });
    }
    await emit({
      type: "task.field_changed",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(input.actor),
      payload: { title: task.title, fieldId: field.fieldId, name: field.name },
    });
  },
);
