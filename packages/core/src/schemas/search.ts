// Lo que se escribe en la búsqueda (PRD §12): cualquier texto corto. Ningún signo es un operador.
import { z } from "zod";
import { hasControlOrDirection } from "./text";

export const SEARCH_QUERY_MAX = 200;
/** Lo más que se devuelve de cada tipo; si hay más, se dice y se afina la búsqueda. */
export const SEARCH_LIMIT = 20;

export const searchQuery = z
  .string()
  .max(SEARCH_QUERY_MAX)
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .refine((value) => value.isWellFormed(), { message: "texto mal formado" })
  .refine((value) => !hasControlOrDirection(value), { message: "sin caracteres de control" });
