// Qué campos personalizados se ven como columnas de la lista: los que dice la URL o, si no dice nada,
// los primeros. Pocos a la vez, para que el título siga cabiendo.
import { FIELD_COLUMNS_MAX } from "@foco/core/task-list";

export function shownFields<F extends { fieldId: string }>(
  asked: readonly string[] | null,
  fields: readonly F[],
): F[] {
  const wanted = asked === null ? null : new Set(asked);
  return fields
    .filter((field) => wanted === null || wanted.has(field.fieldId))
    .slice(0, FIELD_COLUMNS_MAX);
}
