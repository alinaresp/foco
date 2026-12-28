"use client";

// Vista de calendario de un tablero (PRD §7.7, FLUJO §24): sus tareas, también las subtareas, el día que
// vencen. Por mes o por semana; en móvil, una agenda con lo mismo. El mes y la semana van en la URL.
// Arrastrar cambia la fecha al momento; si el servidor la rechaza, la tarea vuelve a su día.
import { boardChannel } from "@foco/core/realtime-protocol";
import type { TaskCard, TaskList } from "@foco/core";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { useMemo, useState, useSyncExternalStore } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { useServerData } from "../api/use-server-data";
import { VIEW_REGION_ID } from "../board/board-place";
import { formatDay } from "../board/format";
import { useSendQueue } from "../board/send-queue";
import { useBoardParams } from "../board/use-board-params";
import { calendarQuery } from "../list/params";
import { useLiveTasks } from "../realtime/use-live";
import { Button } from "../ui/button";
import { useToasts } from "../ui/toast";
import type { CalendarItem } from "./calendar-grid";
import { CalendarTask } from "./calendar-task";
import { longDay, ownRange, rangeTitle, type Scale, shiftDay } from "./range";

function Loading() {
  const t = useTranslations("calendar");
  return <p className="text-muted-foreground min-h-96">{t("loading")}</p>;
}

// Solo se descarga donde se ve: ni en móvil ni en las demás vistas.
const CalendarGrid = dynamic(() => import("./calendar-grid"), { ssr: false, loading: Loading });

const WIDE = "(width >= 48rem)";
const subscribe = (changed: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
const isWide = () => window.matchMedia(WIDE).matches;

interface CalendarViewProps {
  boardId: string;
  /** Hoy, en la zona de la cuenta. */
  today: string;
  /** Lo que cargó el servidor para `initialScale` e `initialDay`. */
  initial: TaskList;
  initialScale: Scale;
  initialDay: string;
}

export function CalendarView(props: CalendarViewProps) {
  return (
    <NuqsAdapter>
      <BoardCalendar {...props} />
    </NuqsAdapter>
  );
}

function BoardCalendar({
  boardId,
  today: loadedToday,
  initial,
  initialScale,
  initialDay,
}: CalendarViewProps) {
  const t = useTranslations("calendar");
  const board = useTranslations("board");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { toast, announce } = useToasts();
  const [params, setParams] = useBoardParams();
  const scale = params.escala ?? "month";
  const day = params.dia ?? loadedToday;
  useLiveTasks([boardChannel(boardId)]);

  const [loadedAt] = useState(() => Date.now());
  const initialInput = { boardId, query: calendarQuery(initialScale, initialDay) };
  useServerData(trpc.tasks.list.queryKey(initialInput), initial);
  const query = calendarQuery(scale, day);
  const { data, error, isPlaceholderData, refetch } = useQuery({
    ...trpc.tasks.list.queryOptions({ boardId, query }),
    ...(query.dueFrom === initialInput.query.dueFrom && query.dueTo === initialInput.query.dueTo
      ? { initialData: initial, initialDataUpdatedAt: loadedAt }
      : {}),
    placeholderData: keepPreviousData,
  });
  const today = data?.today ?? loadedToday;

  /** Adónde se ha soltado cada tarea, hasta que lo diga el servidor. */
  const [moved, setMoved] = useState<ReadonlyMap<string, string>>(new Map());
  const update = useMutation(trpc.tasks.update.mutationOptions());
  const save = useSendQueue();
  const items = useMemo<CalendarItem[]>(() => {
    const categories = new Map(data?.columns.map(({ id, category }) => [id, category]));
    return (data?.tasks ?? []).flatMap((card) => {
      const shown = moved.get(card.id) ?? card.dueDate;
      const category = card.columnId === null ? null : (categories.get(card.columnId) ?? null);
      return shown === null ? [] : [{ card, day: shown, category }];
    });
  }, [data, moved]);

  async function move(card: TaskCard, to: string) {
    const { id: taskId, key } = card;
    setMoved((now) => new Map(now).set(taskId, to));
    const reason = await save(taskId, () =>
      update.mutateAsync({ taskId, changes: { dueDate: to } }),
    );
    if (reason === null) {
      announce(t("moved", { key, day: formatDay(to, card.dueTime) }));
    } else if (reason === "start_after_due") {
      toast({ message: t("beforeStart", { key }) });
    } else {
      toast({
        message: t("notMoved", { key }),
        ...(reason === "failed"
          ? { action: { label: board("retry"), run: () => void move(card, to) } }
          : {}),
      });
    }
    // Lo rechazado vuelve a su día ya; lo guardado sigue donde se soltó hasta releerlo.
    const settle = () =>
      setMoved((now) => {
        // Se ha vuelto a mover mientras tanto: manda lo último.
        if (now.get(taskId) !== to) return now;
        const rest = new Map(now);
        rest.delete(taskId);
        return rest;
      });
    if (reason !== null) settle();
    await queryClient.invalidateQueries(trpc.tasks.pathFilter());
    settle();
  }

  const wide = useSyncExternalStore(subscribe, isWide, () => false);
  const go = (to: string | null) => void setParams({ dia: to });
  const own = ownRange(scale, day);
  const days = Map.groupBy(
    items.filter((item) => item.day >= own.from && item.day <= own.to),
    (item) => item.day,
  );

  return (
    <section
      id={VIEW_REGION_ID}
      tabIndex={-1}
      aria-label={t("region")}
      className="flex flex-col gap-3 outline-offset-4"
    >
      {data?.board.archived === true ? (
        <p className="text-muted-foreground">{board("archived")}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          aria-label={t("previous")}
          onClick={() => go(shiftDay(scale, day, -1))}
        >
          <ChevronLeft aria-hidden="true" className="size-5" />
        </Button>
        <Button variant="secondary" onClick={() => go(null)}>
          {t("today")}
        </Button>
        <Button variant="ghost" aria-label={t("next")} onClick={() => go(shiftDay(scale, day, 1))}>
          <ChevronRight aria-hidden="true" className="size-5" />
        </Button>
        <h2 aria-live="polite" className="text-lg font-semibold" data-user-content>
          {rangeTitle(scale, day)}
        </h2>
        <div className="flex gap-1 md:ms-auto">
          {(["month", "week"] as const).map((one) => (
            <Button
              key={one}
              variant="ghost"
              aria-pressed={scale === one}
              className="aria-pressed:bg-brand-soft aria-pressed:text-on-brand-soft"
              onClick={() => void setParams({ escala: one === "month" ? null : one })}
            >
              {t(one)}
            </Button>
          ))}
        </div>
      </div>
      {error === null ? null : (
        <div className="flex flex-col items-start gap-2">
          <FormMessage kind="error">{t("failed")}</FormMessage>
          <Button variant="secondary" onClick={() => void refetch()}>
            {board("retry")}
          </Button>
        </div>
      )}
      {data?.truncated === true ? (
        <p className="text-muted-foreground">{board("truncated")}</p>
      ) : null}
      {wide ? null : (
        <div className="flex flex-col gap-4 md:hidden" aria-busy={isPlaceholderData}>
          {days.size > 0 ? null : (
            <p className="text-muted-foreground">{t(isPlaceholderData ? "loading" : "empty")}</p>
          )}
          {[...days]
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([date, dayItems]) => (
              <section key={date} className="flex flex-col gap-2">
                <h3 className="flex gap-2 font-semibold">
                  {date === today ? <span>{t("today")}</span> : null}
                  <span data-user-content>{longDay(date)}</span>
                </h3>
                <ul className="flex flex-col gap-2">
                  {dayItems.map((item) => (
                    <li key={item.card.id}>
                      <CalendarTask item={item} roomy />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}
      <div className="max-md:hidden" aria-busy={isPlaceholderData}>
        {wide ? (
          <CalendarGrid
            scale={scale}
            day={day}
            today={today}
            items={items}
            onMove={data?.allowed.write === true ? (card, to) => void move(card, to) : null}
          />
        ) : (
          <Loading />
        )}
      </div>
    </section>
  );
}
