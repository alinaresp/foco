"use client";

// Una columna del tablero: icono de categoría, nombre, contador y «+ Tarea»; owner y admin la
// gestionan desde el menú de su cabecera (DESIGN-SYSTEM §5–§6).
import type { TaskList } from "@foco/core";
import { MoreHorizontal, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ActionMenu } from "./action-menu";
import type { BoardIds } from "./board-ids";
import { CategoryIcon } from "./category-icon";
import { ColumnTarget } from "./drag";
import { iconButtonClass } from "./icon-button";
import type { Category, Column, Editing } from "./use-column-editor";

export function BoardColumn({
  column,
  index,
  count,
  cards,
  allowed,
  instance,
  ids,
  menuOpen,
  onMenu,
  onEdit,
  onShift,
  editor,
  renderCard,
}: {
  column: Column;
  /** Su sitio, de las `count` que hay. */
  index: number;
  count: number;
  cards: TaskList["tasks"];
  allowed: TaskList["allowed"];
  instance: symbol;
  ids: BoardIds;
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  onEdit: (editing: Editing) => void;
  onShift: (direction: -1 | 1) => void;
  /** El formulario abierto en esta columna, si lo hay. */
  editor: ReactNode;
  renderCard: (card: TaskList["tasks"][number]) => ReactNode;
}) {
  const t = useTranslations("board");
  const total = cards.length + column.hidden;
  const edit = (kind: "rename" | "category" | "delete") => () =>
    onEdit({ kind, columnId: column.id });
  return (
    <ColumnTarget board={instance} columnId={column.id} enabled={allowed.write}>
      {({ ref, over }) => (
        <section
          ref={ref}
          aria-label={t("columnRegion", { column: column.name })}
          className={`bg-background flex shrink-0 flex-col gap-2 self-stretch rounded-surface outline-2 transition-colors duration-150 max-md:w-[calc(100%-28px)] max-md:snap-start max-md:scroll-pt-13 max-md:overflow-y-auto max-md:-outline-offset-2 md:w-72 md:outline-offset-4 ${
            over ? "outline-primary outline-dashed" : "outline-transparent"
          }`}
        >
          <header
            className={`flex items-center gap-1 rounded-control max-md:sticky max-md:top-0 max-md:z-20 ${
              over ? "bg-muted" : "bg-background"
            }`}
          >
            <h2 className="flex min-w-0 flex-1 items-center gap-2 font-semibold">
              <CategoryIcon category={column.category} />
              <span className="sr-only">{t(`category.${column.category as Category}`)}</span>
              <span className="truncate" dir="auto" data-user-content>
                {column.name}
              </span>
              <span className="text-muted-foreground text-sm font-normal">
                <span aria-hidden="true" data-user-content>
                  {total}
                </span>
                <span className="sr-only">{t("tasksInColumn", { count: total })}</span>
              </span>
            </h2>
            {allowed.write ? (
              <button
                id={ids.newTask(column.id)}
                type="button"
                className={iconButtonClass}
                aria-label={t("newTaskIn", { column: column.name })}
                title={t("newTaskIn", { column: column.name })}
                onClick={() => onEdit({ kind: "task", columnId: column.id })}
              >
                <Plus aria-hidden="true" className="size-5" />
              </button>
            ) : null}
            {allowed.manageColumns ? (
              <button
                id={ids.columnMenu(column.id)}
                type="button"
                className={iconButtonClass}
                aria-label={t("columnActions", { column: column.name })}
                aria-expanded={menuOpen}
                aria-controls={ids.columnActions(column.id)}
                onClick={(event) => {
                  onMenu(!menuOpen);
                  // En móvil la cabecera sigue a la vista con la columna bajada, y el menú se abre
                  // arriba del todo.
                  event.currentTarget.closest("section")?.scrollTo({ top: 0 });
                }}
              >
                <MoreHorizontal aria-hidden="true" className="size-5" />
              </button>
            ) : null}
          </header>
          {menuOpen ? (
            <ActionMenu
              id={ids.columnActions(column.id)}
              items={[
                { label: t("renameColumn"), act: edit("rename") },
                { label: t("columnCategory"), act: edit("category") },
                ...(index > 0 ? [{ label: t("moveLeft"), act: () => onShift(-1) }] : []),
                ...(index < count - 1 ? [{ label: t("moveRight"), act: () => onShift(1) }] : []),
                ...(count > 1 ? [{ label: t("deleteColumn"), act: edit("delete") }] : []),
              ]}
            />
          ) : null}
          {editor}
          {column.hidden > 0 ? (
            <p className="text-muted-foreground px-1 text-sm">
              {t("columnPartial", { shown: cards.length, total })}
            </p>
          ) : null}
          {total === 0 ? (
            <p className="text-muted-foreground px-1 text-sm">{t("emptyColumn")}</p>
          ) : (
            <ul className="flex flex-col gap-2">{cards.map(renderCard)}</ul>
          )}
        </section>
      )}
    </ColumnTarget>
  );
}
