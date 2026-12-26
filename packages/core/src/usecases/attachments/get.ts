// Un adjunto para descargarlo (attachments.download-requires-read): el de un comentario, quien puede
// leer su tarea; uno sin publicar, solo quien lo subió y mientras pueda leerla.
import { eq } from "drizzle-orm";
import { type Actor, authorize } from "../../auth/can";
import { attachments } from "../../db/schema/attachments";
import { NotFound } from "../../errors";
import { uuidOrNull } from "../../schemas/id";
import { resolveTask } from "../../work/tasks";
import { readUseCase } from "../define";

export interface AttachmentFile {
  storageKey: string;
  name: string;
  contentType: string;
}

export const getAttachment = readUseCase(
  "attachments.get",
  async (tx, input: { actor: Actor; attachmentId: string }): Promise<AttachmentFile> => {
    const { actor } = input;
    const id = uuidOrNull(input.attachmentId);
    if (id === null) throw new NotFound("attachment");
    const [row] = await tx.select().from(attachments).where(eq(attachments.id, id));
    if (row === undefined) throw new NotFound("attachment");
    const task = await resolveTask(tx, row.taskId, undefined, actor);
    await authorize(tx, actor, "task.read", task);
    if (row.commentId === null && (actor.via === "system" || actor.userId !== row.uploadedBy)) {
      throw new NotFound("attachment");
    }
    return { storageKey: row.storageKey, name: row.name, contentType: row.contentType };
  },
);
