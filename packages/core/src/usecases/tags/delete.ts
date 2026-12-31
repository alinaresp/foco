// Borrar un tag del workspace: owner y admin (`structure.manage`, nunca con un token). Se quita de todas
// las tareas que lo llevan, también de las de la papelera y las de un proyecto archivado. Una regla que lo
// tenga como condición deja de actuar, y una que lo ponga falla con `tag_not_found`.
import { eq } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { tags, taskTags } from "../../db/schema/work";
import { Conflict, Forbidden } from "../../errors";
import { eventActor } from "../../events/actor";
import { manageTag } from "../../work/tags";
import { writeUseCase } from "../define";

export const deleteTag = writeUseCase(
  "tags.delete",
  async (
    { tx, emit },
    input: {
      actor: Actor;
      tagId: string;
      /** El nombre que se enseñó al confirmar. */
      name: string;
      /** En cuántas tareas se dijo que estaba (`tags.usage`). */
      tasks: number;
    },
  ): Promise<void> => {
    // `FOR UPDATE`: espera a quien lo está poniendo en una tarea, y quien llegue después no lo encuentra.
    const tag = await manageTag(tx, input.actor, input.tagId, "structure.manage", "update");
    // Tampoco el sistema ni una regla, que `can` no filtra (igual que la purga).
    if (input.actor.via !== "session") throw new Forbidden("tag", "structure.manage");
    // Se borra el que se confirmó: con otro nombre, puede que ya no sea lo que creía quien lo borra.
    if (tag.name !== input.name) throw new Conflict("tag_renamed");
    // Lo mismo si se ha puesto en más. Con el tag bloqueado, ya no puede llegar a otra.
    if ((await tx.$count(taskTags, eq(taskTags.tagId, tag.id))) > input.tasks) {
      throw new Conflict("tag_spread");
    }
    await tx.delete(tags).where(eq(tags.id, tag.id));
    await emit({
      type: "tag.deleted",
      workspaceId: tag.workspaceId,
      actor: eventActor(input.actor),
      payload: { tagId: tag.id, name: tag.name },
    });
  },
);
