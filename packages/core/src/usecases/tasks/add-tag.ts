// Añadir un tag del workspace a una tarea: quien tiene `task.write`. Uno que aún no existe se crea y se
// pone en la misma operación, para quien además puede crear tags.
import type { Actor } from "../../auth/can";
import { newTag } from "../../work/tags";
import { attachTag, putTag } from "../../work/task-tags";
import { writableTask } from "../../work/tasks";
import { writeUseCase } from "../define";

export const addTag = writeUseCase(
  "tasks.add-tag",
  async (
    ctx,
    input: { actor: Actor; taskId: string } & ({ tagId: string } | { newTag: string }),
  ) => {
    const task = await writableTask(ctx.tx, input.actor, input.taskId);
    if ("tagId" in input) {
      await putTag(ctx, input.actor, task, input.tagId);
      return;
    }
    const tag = await newTag(ctx, input.actor, task.workspaceId, input.newTag);
    await attachTag(ctx, input.actor, task, tag);
  },
);
