// Texto de un comentario: Markdown, como la descripción, pero más corto y nunca vacío.
import { markdownText, visible } from "./task";

export const COMMENT_MAX = 5000;

export const commentBody = markdownText(COMMENT_MAX)
  .transform((value) => value.trim())
  .refine(visible, { message: "vacío" });
