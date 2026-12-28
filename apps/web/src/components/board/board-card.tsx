"use client";

// Una tarjeta en el tablero: se arrastra y, si se puede escribir, lleva su menú `⋯` (FLUJO §8).
import type { TaskCard } from "@foco/core";
import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { memo } from "react";
import { ActionMenu } from "./action-menu";
import type { BoardIds } from "./board-ids";
import { CardSlot } from "./drag";
import { iconButtonClass } from "./icon-button";
import { TaskCardView } from "./task-card";
import type { CardPerson } from "./task-meta";

/** Qué se puede pedir para una tarjeta. Funciones estables: si no, se repintan todas. */
export interface CardActions {
  /** Abre su menú; `null`, lo cierra. */
  openMenu: (taskId: string | null) => void;
  moveTo: (taskId: string) => void;
  transfer: (taskId: string) => void;
  trash: (taskId: string) => void;
}

export const BoardCard = memo(function BoardCard({
  card,
  people,
  instance,
  ids,
  write,
  menuOpen,
  actions,
}: {
  card: TaskCard;
  people: ReadonlyMap<string, CardPerson>;
  instance: symbol;
  ids: BoardIds;
  write: boolean;
  menuOpen: boolean;
  actions: CardActions;
}) {
  const t = useTranslations("board");
  const id = ids.card(card.id);
  const choose = (action: (taskId: string) => void) => () => {
    actions.openMenu(null);
    action(card.id);
  };
  return (
    <CardSlot board={instance} taskId={card.id} enabled={write}>
      {({ dragging }) => (
        <div data-task-id={card.id} className="flex flex-col gap-1">
          <TaskCardView
            card={card}
            people={people}
            dragging={dragging}
            draggable={write}
            actions={
              write ? (
                <button
                  id={id}
                  type="button"
                  className={iconButtonClass}
                  aria-label={t("cardActions", { key: card.key })}
                  aria-expanded={menuOpen}
                  aria-controls={`${id}-menu`}
                  onClick={() => actions.openMenu(menuOpen ? null : card.id)}
                >
                  <MoreHorizontal aria-hidden="true" className="size-5" />
                </button>
              ) : null
            }
          />
          {menuOpen && write ? (
            <ActionMenu
              id={`${id}-menu`}
              items={[
                { label: t("moveTo"), act: choose(actions.moveTo) },
                { label: t("transfer"), act: choose(actions.transfer) },
                {
                  label: t("trash"),
                  act: choose((taskId) => {
                    document.getElementById(id)?.focus();
                    actions.trash(taskId);
                  }),
                },
              ]}
            />
          ) : null}
        </div>
      )}
    </CardSlot>
  );
});
