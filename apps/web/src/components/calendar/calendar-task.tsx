// Una tarea en un día del calendario o de la agenda: su columna, su hora y su título. Vencida y sin
// terminar se marca con color y con palabras.
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { MouseEvent } from "react";
import { CategoryIcon } from "../board/category-icon";
import { cardLinkId } from "../board/task-card";
import { taskPath } from "../shell/paths";
import type { CalendarItem } from "./calendar-grid";

export function CalendarTask({
  item: { card, category },
  roomy = false,
  onClick,
}: {
  item: CalendarItem;
  /** En la agenda: a lo ancho y con el título entero. */
  roomy?: boolean;
  onClick?: (event: MouseEvent) => void;
}) {
  const t = useTranslations("board");
  const late = card.dueGroup === "overdue" && category !== "done" && category !== "closed";
  return (
    <Link
      id={cardLinkId(card.key)}
      href={taskPath(card.key)}
      scroll={false}
      prefetch={false}
      draggable={false}
      {...(onClick === undefined ? {} : { onClick })}
      title={roomy ? undefined : card.title}
      data-user-content
      className={`flex w-full min-w-0 items-center gap-1 rounded-control border px-2 text-sm ${
        roomy ? "min-h-11 py-2" : "min-h-7 pointer-coarse:min-h-11"
      } ${
        late
          ? "border-destructive-text bg-destructive-soft text-on-destructive-soft"
          : "border-border bg-muted text-foreground"
      }`}
    >
      {category === null ? null : <CategoryIcon category={category} />}
      {late ? <span className="sr-only">{t("due.overdue")}</span> : null}
      {card.dueTime === null ? null : <span className="shrink-0 tabular-nums">{card.dueTime}</span>}
      <span dir="auto" className={`min-w-0 ${roomy ? "wrap-anywhere" : "truncate"}`}>
        {card.title}
      </span>
    </Link>
  );
}
