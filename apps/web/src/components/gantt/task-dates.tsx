// Las fechas de una tarea en una línea: «5 ene → 12 ene», «Vence 12 ene» o «Empieza 5 ene». Vencida y
// sin terminar, también con palabras.
import type { TaskCard } from "@foco/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { formatDay } from "../board/format";
import { CategoryIcon } from "../board/category-icon";
import { cardLinkId } from "../board/task-card";
import { BlockedMark } from "../dependencies/blocked";
import { taskPath } from "../shell/paths";

export interface GanttItem {
  card: TaskCard;
  category: string | null;
}

export const isLate = ({ card, category }: GanttItem) =>
  card.dueGroup === "overdue" && category !== "done" && category !== "closed";

export function GanttTask({
  item,
  className = "",
  onFocus,
  onBlur,
}: {
  item: GanttItem;
  className?: string;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const t = useTranslations("gantt");
  const board = useTranslations("board");
  const { card, category } = item;
  const { startDate, dueDate } = card;
  const day = (date: string, time: string | null) => (
    <span data-user-content>{formatDay(date, time)}</span>
  );
  return (
    <Link
      id={cardLinkId(card.key)}
      href={taskPath(card.key)}
      scroll={false}
      prefetch={false}
      onFocus={onFocus}
      onBlur={onBlur}
      className={`flex min-h-11 w-full min-w-0 flex-col justify-center text-sm ${className}`}
    >
      <span className="flex min-w-0 items-center gap-1">
        {category === null ? null : <CategoryIcon category={category} />}
        <span dir="auto" title={card.title} className="truncate font-semibold" data-user-content>
          {card.title}
        </span>
        <BlockedMark keys={card.blockedBy} />
      </span>
      <span
        className={`flex gap-1 text-xs ${isLate(item) ? "text-destructive-text" : "text-muted-foreground"}`}
      >
        {isLate(item) ? <span>{board("due.overdue")}</span> : null}
        {startDate !== null && dueDate !== null ? (
          <>
            {day(startDate, card.startTime)}
            <span>{t("until")}</span>
            {day(dueDate, card.dueTime)}
          </>
        ) : dueDate !== null ? (
          <>
            {isLate(item) ? null : <span>{board("due.upcoming")}</span>}
            {day(dueDate, card.dueTime)}
          </>
        ) : startDate !== null ? (
          <>
            <span>{t("starts")}</span>
            {day(startDate, card.startTime)}
          </>
        ) : null}
      </span>
    </Link>
  );
}
