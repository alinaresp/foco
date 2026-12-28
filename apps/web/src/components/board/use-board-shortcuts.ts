"use client";

// Atajos del tablero (DESIGN-SYSTEM §7): solo con el foco en una tarjeta, y nunca al escribir
// (a11y.shortcuts-ignored-in-inputs). Con modificador, siempre; los de una tecla, si están activos.
import { type RefObject, useEffect } from "react";
import type { BoardIds } from "./board-ids";
import { sidePlan, stepPlan } from "./move-plan";
import { isTrashKey, isTyping, matchesKey, useShortcutPrefs } from "./shortcuts";
import type { MoveCard } from "./use-board-moves";

/** Qué hace cada flecha con Alt. Las vecinas se buscan al salir de la cola: dos Alt+→ avanzan dos. */
const ARROWS = {
  ArrowLeft: sidePlan(-1),
  ArrowRight: sidePlan(1),
  ArrowUp: stepPlan(-1),
  ArrowDown: stepPlan(1),
} as const;

export function useBoardShortcuts({
  scroller,
  enabled,
  ids,
  moveCard,
  onMenu,
  onMoveTo,
  onEdit,
  onTrash,
}: {
  scroller: RefObject<HTMLElement | null>;
  enabled: boolean;
  ids: BoardIds;
  moveCard: MoveCard;
  onMenu: (taskId: string) => void;
  onMoveTo: (taskId: string) => void;
  onEdit: (taskId: string) => void;
  onTrash: (taskId: string) => void;
}) {
  const prefs = useShortcutPrefs();
  useEffect(() => {
    const element = scroller.current;
    if (element === null || !enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event.target) || !(event.target instanceof HTMLElement)) return;
      const taskId = event.target.closest<HTMLElement>("[data-task-id]")?.dataset.taskId;
      if (taskId === undefined) return;
      const onlyAlt = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      const plain = !event.altKey && !event.ctrlKey && !event.metaKey;
      const run = (action: (taskId: string) => void) => {
        event.preventDefault();
        action(taskId);
      };
      if (onlyAlt && Object.hasOwn(ARROWS, event.key)) {
        const plan = ARROWS[event.key as keyof typeof ARROWS];
        run(() => void moveCard(taskId, plan, ids.card(taskId)));
      } else if ((event.shiftKey && event.key === "F10" && plain) || event.key === "ContextMenu") {
        run(onMenu);
      } else if (matchesKey(event, prefs.moveKey, prefs)) run(onMoveTo);
      else if (matchesKey(event, prefs.editKey, prefs)) run(onEdit);
      else if (isTrashKey(event, prefs)) run(onTrash);
    };
    element.addEventListener("keydown", onKey);
    return () => element.removeEventListener("keydown", onKey);
  }, [enabled, ids, moveCard, onEdit, onMenu, onMoveTo, onTrash, prefs, scroller]);
}
