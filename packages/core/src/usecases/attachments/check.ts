// ¿Puede subir un archivo de ese tamaño a la tarea? (PRD §5.2): se mira antes de recibirlo, para no
// guardar nada de quien no puede. `attachments.create` lo vuelve a comprobar todo al terminar.
import { type Actor, authorize } from "../../auth/can";
import { ensureWithinQuota } from "../../attachments/quota";
import { authorOf } from "../../comments/resolve";
import { Conflict } from "../../errors";
import { resolveProject } from "../../work/resolve";
import { resolveTask } from "../../work/tasks";
import { readUseCase } from "../define";

export const checkUpload = readUseCase(
  "attachments.check",
  async (
    tx,
    input: { actor: Actor; taskId: string; sizeBytes: number; quotaBytes: number },
  ): Promise<{ taskId: string; freeBytes: number }> => {
    const { actor, quotaBytes, sizeBytes } = input;
    authorOf(actor);
    const task = await resolveTask(tx, input.taskId, undefined, actor);
    await authorize(tx, actor, "task.comment", task);
    if ((await resolveProject(tx, task.projectId)).archived) throw new Conflict("project_archived");
    if (task.trashed) throw new Conflict("task_trashed");
    const { freeBytes } = await ensureWithinQuota(tx, {
      workspaceId: task.workspaceId,
      quotaBytes,
      addedBytes: sizeBytes,
    });
    return { taskId: task.taskId, freeBytes };
  },
);
