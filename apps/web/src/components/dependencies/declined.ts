/** Se preguntó antes de dar por hecha una tarea bloqueada, y se dejó donde estaba: no es un fallo. */
export class Declined extends Error {
  override readonly name = "Declined";
}

/** Lo que devuelve `reasonOf` para `Declined`. */
export const DECLINED = "declined";
