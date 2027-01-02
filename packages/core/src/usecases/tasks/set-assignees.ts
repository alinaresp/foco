// Fijar los asignados de una tarea (PRD §8.1): quien tiene `task.write`. Con `add` y `remove` se cambia
// solo a esas personas sobre la lista del momento, con la tarea bloqueada: quien marca a una no deshace
// lo que otro acaba de asignar.
import type { Actor } from "../../auth/can";
import { type AssigneeChange, changeAssignees } from "../../work/assignees";
import { writableTask } from "../../work/tasks";
import { writeUseCase } from "../define";

export const setAssignees = writeUseCase(
  "tasks.set-assignees",
  async (
    ctx,
    input: { actor: Actor; taskId: string } & AssigneeChange,
    // Sin la lista que había: quien puede escribir puede no poder leer (un token con solo `write`).
  ): Promise<{ changed: boolean }> => {
    const task = await writableTask(ctx.tx, input.actor, input.taskId);
    await changeAssignees(ctx, input.actor, task, input);
    return { changed: true };
  },
);
