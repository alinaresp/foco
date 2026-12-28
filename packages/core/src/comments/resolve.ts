// Un comentario se resuelve siempre desde su tarea: el de otra no existe para la indicada, aunque se
// vean las dos (idor.comment-of-other-task). La tarea ya está bloqueada por `writableTask`.
import { and, eq } from "drizzle-orm";
import type { Actor } from "../auth/can";
import type { Tx } from "../db/client";
import { comments } from "../db/schema/comments";
import { Forbidden, Invalid, NotFound } from "../errors";
import { commentBody } from "../schemas/comment";
import { uuidOrNull } from "../schemas/id";

export function parseBody(bodyMd: string): string {
  const parsed = commentBody.safeParse(bodyMd);
  if (!parsed.success) throw new Invalid("comment_invalid", ["bodyMd"]);
  return parsed.data;
}

/** También el hueco de uno borrado (`deleted`), que conserva sus respuestas. */
export async function commentOf(tx: Tx, taskId: string, commentId: string) {
  const id = uuidOrNull(commentId);
  if (id === null) throw new NotFound("comment");
  const [row] = await tx
    .select({
      id: comments.id,
      parentId: comments.parentId,
      authorId: comments.authorId,
      bodyMd: comments.bodyMd,
      deletedAt: comments.deletedAt,
    })
    .from(comments)
    .where(and(eq(comments.id, id), eq(comments.taskId, taskId)));
  if (row === undefined) throw new NotFound("comment");
  const { deletedAt, ...comment } = row;
  return { ...comment, deleted: deletedAt !== null };
}

/** La persona que comenta: con sesión o con su token. Ni el sistema ni una automatización firman; el de una
 * regla no pasa por aquí. */
export function authorOf(actor: Actor): string {
  if (actor.via === "session" || actor.via === "token") return actor.userId;
  throw new Forbidden("task", "task.comment");
}
