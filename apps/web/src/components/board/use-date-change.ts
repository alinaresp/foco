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
  const [moved, setMoved] = useState<readonly { taskId: string; changes: Partial<Dates> }[]>([]);

  /** La tarea con las fechas que se acaban de soltar. */
  const withDates = useCallback(
    (card: TaskCard): TaskCard =>
      moved
        .filter(({ taskId }) => taskId === card.id)
        .reduce((shown, { changes }) => ({ ...shown, ...changes }), card),
    [moved],
  );

  async function change(card: TaskCard, changes: Partial<Dates>) {
    const { id: taskId, key } = card;
    // Cada cambio por separado: si uno falla, se quita ese y no los que han venido después.
    const painted = { taskId, changes };
    setMoved((now) => [...now, painted]);
    const reason = await save(taskId, () => update.mutateAsync({ taskId, changes }));
    if (reason === null) {
      // Solo lo que se ha guardado: la otra fecha puede estar aún pendiente.
      const start = changes.startDate ? formatDay(changes.startDate, card.startTime) : null;
      const due = changes.dueDate ? formatDay(changes.dueDate, card.dueTime) : null;
      if (start !== null && due !== null) announce(t("both", { key, start, due }));
      else if (start !== null) announce(t("start", { key, day: start }));
      else if (due !== null) announce(t("due", { key, day: due }));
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
    const settle = () => setMoved((now) => now.filter((one) => one !== painted));
    if (reason !== null) settle();
    await queryClient.invalidateQueries(trpc.tasks.pathFilter());
    settle();
  }
  return { withDates, change };
}
