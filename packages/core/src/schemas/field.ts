// Campos personalizados (PRD §8.1, punto 8): sus tipos, sus topes y qué valor admite cada uno. Sin
// dependencias del servidor: lo usan los casos de uso, la API y los formularios.
import { z } from "zod";
import { visibleName } from "./structure";
import { calendarDate, lineText } from "./task";

export const FIELD_TYPES = ["text", "number", "date", "checkbox", "select"] as const;
export const fieldType = z.enum(FIELD_TYPES);
export type FieldType = z.infer<typeof fieldType>;

export const FIELD_NAME_MAX = 40;
export const FIELD_TEXT_MAX = 500;
/** Hasta aquí un número de JavaScript conserva los enteros y los céntimos que se escriben. */
export const FIELD_NUMBER_MAX = 1_000_000_000_000;
/** Salvo cero, nada más pequeño: se vería como cero. */
export const FIELD_NUMBER_MIN = 1e-12;
export const FIELDS_PER_PROJECT = 50;
export const OPTIONS_PER_FIELD = 50;

/** Nombre de un campo o de una opción: de 1 a 40 caracteres. */
export const fieldName = visibleName(FIELD_NAME_MAX);

export interface FieldOption {
  optionId: string;
  name: string;
}

/** Lo que vale un campo en una tarea: en una lista, el id de la opción. */
export type FieldValue = string | number | boolean;

/** Qué se admite en cada tipo: nada se convierte, «3» no es un número ni «true» una casilla. */
export function fieldValue(
  type: FieldType,
  options: readonly FieldOption[],
): z.ZodType<FieldValue> {
  switch (type) {
    case "text":
      return lineText(FIELD_TEXT_MAX);
    case "number":
      // `+ 0`: el cero negativo se guardaría como cero y parecería otro valor.
      return z
        .number()
        .min(-FIELD_NUMBER_MAX)
        .max(FIELD_NUMBER_MAX)
        .refine((value) => value === 0 || Math.abs(value) >= FIELD_NUMBER_MIN)
        .transform((value) => value + 0);
    case "date":
      return calendarDate;
    case "checkbox":
      return z.boolean();
    case "select":
      return z.string().refine((value) => options.some(({ optionId }) => optionId === value));
  }
}
