"use client";

// Cambiar las fechas de una tarea arrastrándola, en el calendario y en el gantt: se pinta al momento
// encima de lo leído. Si el servidor lo rechaza se quita, así que la tarea vuelve a su sitio, y se dice por
// qué; si se guarda, se queda hasta releerlo.
import type { TaskCard } from "@foco/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { useTRPC } from "../api/trpc";
import { useToasts } from "../ui/toast";
import { formatDay } from "./format";
import { useSendQueue } from "./send-queue";

type Dates = Pick<TaskCard, "startDate" | "dueDate">;

export function useDateChange() {
  const t = useTranslations("dates");
  const board = useTranslations("board");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { toast, announce } = useToasts();
  const update = useMutation(trpc.tasks.update.mutationOptions());
  const save = useSendQueue();
  const [moved, setMoved] = useState<ReadonlyMap<string, Partial<Dates>>>(new Map());

  /** La tarea con las fechas que se acaban de soltar. */
  const withDates = useCallback(
    (card: TaskCard): TaskCard => ({ ...card, ...moved.get(card.id) }),
    [moved],
  );

  async function change(card: TaskCard, changes: Partial<Dates>) {
    const { id: taskId, key } = card;
    // Dos arrastres seguidos: el segundo no deshace lo pintado por el primero.
    const painted = { ...moved.get(taskId), ...changes };
    setMoved((now) => new Map(now).set(taskId, painted));
    const reason = await save(taskId, () => update.mutateAsync({ taskId, changes }));
    if (reason === null) {
      const { startDate, dueDate } = { ...card, ...changes };
      const start = startDate === null ? "" : formatDay(startDate, card.startTime);
      const due = dueDate === null ? "" : formatDay(dueDate, card.dueTime);
      announce(
        changes.startDate === undefined
          ? t("due", { key, day: due })
          : dueDate === null
            ? t("start", { key, day: start })
            : t("both", { key, start, due }),
      );
    } else if (reason === "start_after_due") {
      toast({ message: t("beforeStart", { key }) });
    } else {
      toast({
        message: t("failed", { key }),
        ...(reason === "failed"
          ? { action: { label: board("retry"), run: () => void change(card, changes) } }
          : {}),
      });
    }
    const settle = () =>
      setMoved((now) => {
        // Se ha vuelto a mover mientras tanto: manda lo último.
        if (now.get(taskId) !== painted) return now;
        const rest = new Map(now);
        rest.delete(taskId);
        return rest;
      });
    if (reason !== null) settle();
    await queryClient.invalidateQueries(trpc.tasks.pathFilter());
    settle();
  }
  return { withDates, change };
}
