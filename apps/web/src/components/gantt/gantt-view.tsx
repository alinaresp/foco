"use client";

// Vista de gantt de un tablero (PRD §7.7, FLUJO §24): las tareas con alguna fecha, también las subtareas,
// de la que empieza antes a la que empieza después, con las flechas de quién bloquea a quién. Arrastrar
// cambia fechas y une tareas; el servidor decide, y lo que rechaza vuelve a su sitio. En móvil, una lista.
import { boardChannel } from "@foco/core/realtime-protocol";
import type { TaskList } from "@foco/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useMemo, useRef } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { useServerData } from "../api/use-server-data";
import { VIEW_REGION_ID } from "../board/board-place";
import { useSendQueue } from "../board/send-queue";
import { useDateChange } from "../board/use-date-change";
import { dayNumber } from "../calendar/range";
import { GANTT_QUERY } from "../list/params";
import { useLiveTasks } from "../realtime/use-live";
import { useProblemText } from "../task/problems";
import { Button } from "../ui/button";
import { useToasts } from "../ui/toast";
import { useWide } from "../ui/use-wide";
import { barOf, changesOf } from "./bars";
import type { GanttHandle } from "./gantt-chart";
import { type GanttItem, GanttTask } from "./task-dates";

function Loading() {
  const t = useTranslations("gantt");
  return <p className="text-muted-foreground min-h-96">{t("loading")}</p>;
}

const GanttChart = dynamic(() => import("./gantt-chart").then((module) => module.GanttChart), {
  ssr: false,
  loading: Loading,
});

export function GanttView({ boardId, initial }: { boardId: string; initial: TaskList }) {
  const t = useTranslations("gantt");
  const board = useTranslations("board");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { toast, announce } = useToasts();
  const problemText = useProblemText();
  useLiveTasks([boardChannel(boardId)]);
  const options = trpc.tasks.list.queryOptions({ boardId, query: GANTT_QUERY });
  useServerData(options.queryKey, initial);
  const { data: loaded, error, refetch } = useQuery({ ...options, initialData: initial });
  const data = loaded ?? initial;
  const { withDates, change } = useDateChange();

  const items = useMemo<GanttItem[]>(() => {
    const categories = new Map(data.columns.map(({ id, category }) => [id, category]));
    const from = ({ card }: GanttItem) => barOf(card)?.from ?? 0;
    const to = ({ card }: GanttItem) => barOf(card)?.to ?? 0;
    return (
      data.tasks
        .map((card) => ({
          card,
          category: card.columnId === null ? null : (categories.get(card.columnId) ?? null),
        }))
        .sort((a, b) => from(a) - from(b) || to(a) - to(b) || a.card.number - b.card.number)
        // Se ordena por lo leído: una barra no cambia de fila mientras se guarda.
        .map((item) => ({ ...item, card: withDates(item.card) }))
    );
  }, [data, withDates]);

  const link = useMutation(trpc.dependencies.add.mutationOptions());
  const save = useSendQueue();
  async function join(from: GanttItem, to: GanttItem) {
    const names = { from: from.card.key, to: to.card.key };
    const reason = await save(from.card.id, () =>
      link.mutateAsync({ taskId: from.card.id, otherTaskId: to.card.id, relation: "blocks" }),
    );
    if (reason === null) announce(t("linked", names));
    else toast({ message: `${t("notLinked", names)} ${problemText(reason)}` });
    await queryClient.invalidateQueries(trpc.tasks.pathFilter());
  }

  const chart = useRef<GanttHandle>(null);
  const wide = useWide();
  const write = data.allowed.write;
  return (
    <section
      id={VIEW_REGION_ID}
      tabIndex={-1}
      aria-label={t("region")}
      className="flex flex-col gap-3 outline-offset-4"
    >
      {data.board.archived ? <p className="text-muted-foreground">{board("archived")}</p> : null}
      {error === null ? null : (
        <div className="flex flex-col items-start gap-2">
          <FormMessage kind="error">{t("failed")}</FormMessage>
          <Button variant="secondary" onClick={() => void refetch()}>
            {board("retry")}
          </Button>
        </div>
      )}
      {data.truncated ? <p className="text-muted-foreground">{board("truncated")}</p> : null}
      {items.length === 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
      ) : (
        <>
          {wide ? null : (
            <ul className="divide-border border-border bg-card divide-y rounded-surface border md:hidden">
              {items.map((item) => (
                <li key={item.card.id}>
                  <GanttTask item={item} className="px-3 py-2" />
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-3 max-md:hidden">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button variant="secondary" onClick={() => chart.current?.showToday()}>
                {t("today")}
              </Button>
              {write ? <p className="text-muted-foreground flex-1 text-sm">{t("help")}</p> : null}
            </div>
            {wide ? (
              <GanttChart
                ref={chart}
                items={items}
                links={data.links}
                today={dayNumber(data.today)}
                onChange={
                  write
                    ? ({ card }, after) => {
                        const changes = changesOf(card, after);
                        if (Object.keys(changes).length > 0) void change(card, changes);
                      }
                    : null
                }
                onLink={write ? (from, to) => void join(from, to) : null}
              />
            ) : (
              <Loading />
            )}
          </div>
        </>
      )}
    </section>
  );
}
