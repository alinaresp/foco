// La bitácora de una tarea (PRD §15), por su clave o su id: quien la puede leer hoy, también en la
// papelera.
import { type Activity, activityOf } from "../../activity/views";
import { type Actor, authorize } from "../../auth/can";
import { resolveTask } from "../../work/tasks";
import { readUseCase } from "../define";

export const taskActivity = readUseCase(
  "activity.task",
  async (
    tx,
    input: { actor: Actor; taskId: string; before?: string | null },
  ): Promise<Activity> => {
    const task = await resolveTask(tx, input.taskId, undefined, input.actor);
    await authorize(tx, input.actor, "task.read", task);
    const { workspaceId, taskId } = task;
    return activityOf(tx, input.actor, { kind: "task", workspaceId, taskId }, input.before ?? null);
  },
);
