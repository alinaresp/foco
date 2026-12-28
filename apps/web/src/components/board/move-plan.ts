// Adónde va una tarjeta: cálculos puros sobre el tablero del momento. Un plan se evalúa al salir de la
// cola de movimientos (use-board-moves.ts), con el tablero que dejó el anterior.
import type { TaskList } from "@foco/core";
import type { MoveChoice } from "./move-dialog";
import type { Edge } from "./drag";

type Card = TaskList["tasks"][number];
/** Lo que necesita un cálculo del tablero. */
export type Board = Pick<TaskList, "tasks" | "columns">;

/** `afterTaskId`: la tarjeta que queda encima; `null`, la primera; sin él, al final. `"next"`: tras la
 * que tenga debajo, que no se enseña. */
export interface MoveTarget {
  columnId: string;
  afterTaskId: string | null | undefined;
}
/** `null`: no hay nada que mover. */
export type MovePlan = (current: Board, card: Card) => MoveTarget | null;

const cardsIn = (board: Board, columnId: string | null) =>
  board.tasks.filter((task) => task.columnId === columnId);

/** Si puede haber tarjetas suyas debajo de las que se enseñan. */
const hasHidden = (board: Board, columnId: string) =>
  (board.columns.find((column) => column.id === columnId)?.hidden ?? 0) > 0;

/** Las tarjetas con el movimiento hecho, y la que se movió. */
export function applyMove(
  { tasks }: Board,
  card: Card,
  { columnId, afterTaskId }: MoveTarget,
): { tasks: Card[]; moved: Card } {
  const rest = tasks.filter((task) => task.id !== card.id);
  const inColumn = rest.filter((task) => task.columnId === columnId);
  let at: number;
  if (afterTaskId === undefined || afterTaskId === "next") {
    const last = inColumn.at(-1);
    at = last === undefined ? rest.length : rest.indexOf(last) + 1;
  } else if (afterTaskId === null) {
    const first = inColumn[0];
    at = first === undefined ? rest.length : rest.indexOf(first);
  } else {
    at = rest.findIndex((task) => task.id === afterTaskId) + 1;
  }
  const moved = { ...card, columnId };
  return { tasks: [...rest.slice(0, at), moved, ...rest.slice(at)], moved };
}

/** El mismo movimiento, ya confirmado: a esa columna aunque el tablero haya cambiado, y donde diga el
 * plan si la vecina sigue en ella; si no, al final. */
export const confirmed =
  (columnId: string, plan: MovePlan): MovePlan =>
  (now, card) => {
    const again = plan(now, card);
    if (again === null && card.columnId === columnId) return null;
    const after = again?.columnId === columnId ? again.afterTaskId : undefined;
    const there =
      typeof after !== "string" ||
      after === "next" ||
      now.tasks.some((task) => task.id === after && task.columnId === columnId);
    return { columnId, afterTaskId: there ? after : undefined };
  };

/** Soltarla en una columna, sobre una mitad de otra tarjeta o en el hueco. */
export const dropPlan =
  (columnId: string, over: { taskId: string; edge: Edge } | null): MovePlan =>
  (current, card) => {
    const own = cardsIn(current, columnId);
    const others = own.filter((task) => task.id !== card.id);
    let after: string | null | undefined;
    if (over !== null) {
      const index = others.findIndex((task) => task.id === over.taskId);
      // Si la tarjeta señalada ya no está, el servidor lo dice y un toast lo explica.
      if (over.edge === "bottom" || index === -1) after = over.taskId;
      else after = index === 0 ? null : others[index - 1]!.id;
    }
    // Soltar en su mismo sitio no es un movimiento.
    if (card.columnId === columnId) {
      const index = own.findIndex((task) => task.id === card.id);
      const previous = index <= 0 ? null : own[index - 1]!.id;
      if (after === previous || (after === undefined && index === own.length - 1)) return null;
    }
    return { columnId, afterTaskId: after };
  };

/** Alt+← y Alt+→: arriba de la columna vecina. */
export const sidePlan =
  (step: -1 | 1): MovePlan =>
  (current, card) => {
    const index = current.columns.findIndex((column) => column.id === card.columnId);
    const next = index === -1 ? undefined : current.columns[index + step];
    return next === undefined ? null : { columnId: next.id, afterTaskId: null };
  };

/** Alt+↑ y Alt+↓: un puesto en su columna. */
export const stepPlan =
  (step: -1 | 1): MovePlan =>
  (current, card) => {
    if (card.columnId === null) return null;
    const { columnId } = card;
    const own = cardsIn(current, columnId);
    const index = own.findIndex((task) => task.id === card.id);
    if (step === 1 && index === own.length - 1) {
      return hasHidden(current, columnId) ? { columnId, afterTaskId: "next" } : null;
    }
    if (step === -1 && index <= 0) return null;
    // Arriba: tras la que va dos por encima; abajo: tras la siguiente.
    const after = step === -1 ? (index >= 2 ? own[index - 2]!.id : null) : own[index + 1]!.id;
    return { columnId, afterTaskId: after };
  };

/** «Mover a»: arriba o abajo de una columna. */
export const choicePlan =
  ({ columnId, position }: MoveChoice): MovePlan =>
  (current, card) => {
    const own = cardsIn(current, columnId);
    const index = own.findIndex((task) => task.id === card.id);
    // Ya está ahí: arriba siendo la primera, o abajo siendo la última (si se sabe: puede haber más
    // tarjetas debajo sin mostrar).
    const already =
      index !== -1 &&
      (position === "top"
        ? index === 0
        : !hasHidden(current, columnId) && index === own.length - 1);
    if (already) return null;
    // Abajo es «al final» para el servidor, que conoce la columna entera.
    return { columnId, afterTaskId: position === "top" ? null : undefined };
  };

/** La tarjeta que hereda el foco si esta deja el tablero: la siguiente de su columna o la anterior. */
export function heirOf(board: Board, taskId: string): { columnId: string | null; next?: string } {
  const columnId = board.tasks.find((task) => task.id === taskId)?.columnId ?? null;
  const own = cardsIn(board, columnId);
  const index = own.findIndex((task) => task.id === taskId);
  const next = own[index + 1] ?? own[index - 1];
  return next === undefined ? { columnId } : { columnId, next: next.id };
}
