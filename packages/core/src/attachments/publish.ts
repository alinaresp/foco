// Los archivos subidos pasan a ser de su comentario (PRD §7.2): todos o ninguno, y solo los que esa
// persona subió a esa tarea y no están ya en otro (idor.attach-foreign-upload).
import { and, eq, isNull } from "drizzle-orm";
import type { Tx } from "../db/client";
import { inUuids } from "../db/in-uuids";
import { attachments } from "../db/schema/attachments";
import { Conflict, Invalid } from "../errors";
import { MAX_ATTACHMENTS } from "../schemas/attachment";
import { uuidOrNull } from "../schemas/id";

export async function publishAttachments(
  tx: Tx,
  input: { ids: readonly string[]; taskId: string; commentId: string; authorId: string },
): Promise<void> {
  const { taskId, commentId, authorId } = input;
  if (input.ids.length === 0) return;
  if (input.ids.length > MAX_ATTACHMENTS)
    throw new Invalid("too_many_attachments", ["attachmentIds"]);
  const ids = new Set(input.ids.map(uuidOrNull));
  if (!ids.has(null)) {
    const published = await tx
      .update(attachments)
      .set({ commentId })
      .where(
        and(
          inUuids(attachments.id, [...ids] as string[]),
          eq(attachments.taskId, taskId),
          eq(attachments.uploadedBy, authorId),
          isNull(attachments.commentId),
        ),
      )
      .returning({ id: attachments.id });
    if (published.length === ids.size) return;
  }
  // Ajeno, inexistente, caducado o ya publicado: siempre lo mismo.
  throw new Conflict("attachment_gone");
}
