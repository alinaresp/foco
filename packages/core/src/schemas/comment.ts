// Texto de un comentario: Markdown, como la descripción, pero más corto y nunca vacío.
import { markdownText, visible } from "./task";

export const COMMENT_MAX = 5000;

export const commentBody = markdownText(COMMENT_MAX)
  // Sin líneas vacías alrededor. La sangría de la primera se queda: en Markdown puede ser código.
  .transform((value) => value.replace(/^(?:[ \t]*\n)+/, "").trimEnd())
  .refine(visible, { message: "vacío" });
