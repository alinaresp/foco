// Lo que un token deja ver de un evento que su cuenta sí puede recibir (TRD §8), en vivo y al
// reconectar: los de foco exigen `pomodoro` o `read`; todos los demás, `read`. Y, limitado a un workspace,
// solo los de ese.
import type { Scope } from "../tokens/values";
import type { StoredEvent } from "../events/outbox";
import { isFocusEvent } from "./channels";
import { parseChannel, type RealtimeEvent } from "./protocol";

/** El evento de foco solo con su temporizador, sin nada de la tarea ni de dónde está. */
export function withoutFocusTask(event: RealtimeEvent): RealtimeEvent {
  // Sin el campo: ya viene recortado para un token limitado.
  if (event["taskId"] === null || event["taskId"] === undefined) return event;
  const payload = { ...(event["payload"] as object), task: { visible: false } };
  return { ...event, workspaceId: null, projectId: null, boardId: null, taskId: null, payload };
}

/** El evento tal como le toca a ese socket; `null` si no le toca. `scopes` es `null` en una sesión. */
export function eventForScopes(
  channel: string,
  event: RealtimeEvent,
  scopes: readonly Scope[] | null,
): RealtimeEvent | null {
  if (scopes === null || scopes.includes("read")) return event;
  const focus = parseChannel(channel)?.kind === "user" && event.type.startsWith("pomodoro.");
  return focus && scopes.includes("pomodoro") ? withoutFocusTask(event) : null;
}

/** Lo que queda del evento (`seen`, en la forma que le toca a la cuenta) para un token limitado a un
 * workspace; `null` si nada. Se mira el guardado: el que sale puede no decir de qué workspace es, y que
 * haya un aviso en otro ya es saber algo de él. Del foco que no es del suyo, solo que algo cambió: la cuenta
 * tiene uno a la vez, y lo que le toque saber lo da `focus.status`. */
export function eventWithin(
  stored: StoredEvent,
  seen: RealtimeEvent,
  onlyWorkspaceId: string | null,
): RealtimeEvent | null {
  if (onlyWorkspaceId === null || stored.workspaceId === onlyWorkspaceId) return seen;
  // Lo que no es de ningún workspace, como que leyó un aviso, tampoco: pudo ser de otro.
  if (!isFocusEvent(stored)) return null;
  const { id, seq, createdAt, type } = seen;
  return { id, seq, createdAt, type };
}
