// Eliminar para siempre una tarea de la papelera (PRD §8.3, FLUJO §11): owner y admin, nunca con un
// token (DP-16). También de un proyecto archivado: lo que está en la papelera ya no es parte de él.
import type { Actor } from "../../auth/can";
import { Conflict, Forbidden } from "../../errors";
import { eventActor } from "../../events/actor";
import { purgeTasks } from "../../work/purge";
import { writableTask } from "../../work/tasks";
import { requireSameTrashing } from "../../work/trashing";
import { writeUseCase } from "../define";

export const purgeTask = writeUseCase(
  "tasks.purge",
  async (
    { tx, emitAll },
    input: {
      actor: Actor;
      taskId: string;
      /** La marca del envío que se confirmó: si se restauró y se volvió a enviar, ya es otra cosa. */
      trashedAt: string;
    },
  ): Promise<void> => {
    const task = await writableTask(tx, input.actor, input.taskId, {
      action: "task.purge",
      lock: "update",
      allowTrashed: true,
      allowArchived: true,
    });
    // Tampoco el sistema, que `can` no filtra: su purga por antigüedad va por otro camino.
    if (input.actor.via !== "session") throw new Forbidden("task", "task.purge");
    if (!task.trashed) throw new Conflict("task_not_trashed");
    await requireSameTrashing(tx, task.taskId, input.trashedAt);
    const { taskId, workspaceId, projectId, boardId, title, parentTaskId } = task;
    await emitAll(
      await purgeTasks(
        tx,
        [{ taskId, workspaceId, projectId, boardId, title, parentTaskId }],
        eventActor(input.actor),
      ),
    );
  },
);
