// Quitar un archivo que se subió y aún no se ha publicado con su comentario: solo quien lo subió, y
// para nadie más existe. Vale también si ya no puede comentar o la tarea está en la papelera.
import { and, eq, isNull } from "drizzle-orm";
import { type Actor, authorize } from "../../auth/can";
import { lockWorkspaceForWrite } from "../../auth/resolve";
import { attachments } from "../../db/schema/attachments";
import { Forbidden, NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { uuidOrNull } from "../../schemas/id";
import { resolveTask } from "../../work/tasks";
import { writeUseCase } from "../define";

export const removeAttachment = writeUseCase(
  "attachments.remove",
  async ({ tx, emit }, input: { actor: Actor; attachmentId: string }): Promise<void> => {
    const { actor } = input;
    if (actor.via !== "session") throw new Forbidden("attachment", "attachment.remove");
    const id = uuidOrNull(input.attachmentId);
    if (id === null) throw new NotFound("attachment");
    const draft = and(
      eq(attachments.id, id),
      eq(attachments.uploadedBy, actor.userId),
      isNull(attachments.commentId),
    );
    const [found] = await tx.select({ taskId: attachments.taskId }).from(attachments).where(draft);
    if (found === undefined) throw new NotFound("attachment");
    const task = await resolveTask(tx, found.taskId, undefined, actor);
    await authorize(tx, actor, "task.read", task);
    // Antes que la fila, como quien borra el workspace.
    await lockWorkspaceForWrite(tx, task.workspaceId, "accept");
    // Si se está publicando a la vez, espera y ya no lo encuentra.
    const gone = await tx.delete(attachments).where(draft).returning({ id: attachments.id });
    if (gone.length === 0) throw new NotFound("attachment");
    await emit({
      type: "attachment.removed",
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: eventActor(actor),
      payload: { title: task.title, attachmentId: id },
    });
  },
);
