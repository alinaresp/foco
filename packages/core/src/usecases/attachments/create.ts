// Apuntar un archivo ya guardado como adjunto de una tarea (PRD §7.2, TRD D41): quien puede comentarla.
// Queda sin comentario, y solo lo ve quien lo subió, hasta que se publique el suyo.
import type { Actor } from "../../auth/can";
import { ensureWithinQuota, lockQuota } from "../../attachments/quota";
import { authorOf } from "../../comments/resolve";
import { attachments } from "../../db/schema/attachments";
import { eventActor } from "../../events/actor";
import { writableTask } from "../../work/tasks";
import { writeUseCase } from "../define";

export interface UploadedFile {
  storageKey: string;
  name: string;
  contentType: string;
  sizeBytes: number;
}

export const createAttachment = writeUseCase(
  "attachments.create",
  async (
    { tx, emit },
    input: { actor: Actor; taskId: string; file: UploadedFile; quotaBytes: number },
  ): Promise<{ attachmentId: string }> => {
    const { actor, file, quotaBytes } = input;
    const uploadedBy = authorOf(actor);
    const task = await writableTask(tx, actor, input.taskId, { action: "task.comment" });
    const { workspaceId, taskId } = task;
    await lockQuota(tx, workspaceId);
    await ensureWithinQuota(tx, { workspaceId, quotaBytes, addedBytes: file.sizeBytes });
    const [row] = await tx
      .insert(attachments)
      .values({ workspaceId, taskId, uploadedBy, ...file })
      .returning({ id: attachments.id });
    const attachmentId = row!.id;
    await emit({
      type: "attachment.uploaded",
      workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId,
      actor: eventActor(actor),
      payload: { title: task.title, attachmentId },
    });
    return { attachmentId };
  },
);
