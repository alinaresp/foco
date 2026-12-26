// Comentarios de prueba creados directamente en la base, para preparar los casos de uso.
import { comments } from "../src/db/schema/comments";
import type { TestDb } from "./db";

export async function addComment(
  db: TestDb,
  input: { taskId: string; authorId: string; bodyMd?: string; parentId?: string },
): Promise<string> {
  const { taskId, authorId, bodyMd = "Hola", parentId = null } = input;
  const [row] = await db
    .insert(comments)
    .values({ taskId, authorId, bodyMd, parentId })
    .returning({ id: comments.id });
  return row!.id;
}
