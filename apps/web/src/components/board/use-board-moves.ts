"use client";

// Mover tarjetas: el movimiento se pinta al instante y, si el servidor lo rechaza, la tarjeta vuelve a
// su sitio y un toast da el motivo y «Reintentar» (DESIGN-SYSTEM §9).
import type { TaskList } from "@foco/core";
import { type QueryKey, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef } from "react";
import { apiError } from "../api/errors";
import { useTRPC } from "../api/trpc";
import { type BlockedCheck, TASK_BLOCKED, useBlockedConfirm } from "../dependencies/blocked";
import { holdRefresh } from "../realtime/refresh";
import { reasonOf, sendInTurn } from "../task/use-task";
import { useToasts } from "../ui/toast";
import type { BoardIds } from "./board-ids";
import { applyMove, confirmed, type MovePlan } from "./move-plan";
import { type SendQueue, useQueue, useSendThrough } from "./send-queue";

/** `focusId`: el control que recupera el foco, porque la tarjeta cambia de lista. */
export type MoveCard = (taskId: string, plan: MovePlan, focusId?: string) => Promise<void>;

export function useBoardMoves({
  queryKey,
  tasks,
  ids,
}: {
  /** La consulta del tablero, donde se pinta. */
  queryKey: QueryKey;
  /** Lo que se está mostrando. */
  tasks: TaskList["tasks"];
  ids: BoardIds;
}): {
  moveCard: MoveCard;
  /** Por la misma cola que los movimientos: uno pendiente llega antes de que la tarea se vaya. */
  send: SendQueue;
  /** Quién recibe el foco cuando se pinte el próximo cambio, si se pierde con él. */
  focusNext: (id: string) => void;
  /** Si el último cambio pintado es propio. */
  ownMove: RefObject<boolean>;
  /** La pregunta antes de dar por hecha una tarea bloqueada. */
  dialog: ReactNode;
} {
  const t = useTranslations("board");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { toast, announce } = useToasts();
  const { mutateAsync: moveTask } = useMutation(trpc.tasks.move.mutationOptions());
  const { confirm, dialog } = useBlockedConfirm();
  const ownMove = useRef(false);
  // Los movimientos van en cola, uno tras otro: el siguiente partiría de un estado que el servidor
  // aún no tiene, y deshacer uno restauraría también los demás. Ninguno se pierde (un Alt+↑ justo
  // tras un Alt+↓ se aplica cuando el primero termina).
  const enqueue = useQueue();
  const send = useSendThrough(enqueue);
  const retry = useRef<MoveCard>(async () => {});

  // La caché avisa en otra vuelta del bucle de eventos, así que el foco se recupera en un efecto y no
  // al escribirla. Solo si se perdió al cambiar la tarjeta de lista: quien ya está en otro control no
  // lo pierde.
  const focusAfter = useRef<string | null>(null);
  useEffect(() => {
    if (focusAfter.current === null) return;
    const active = document.activeElement;
    if (active === null || active === document.body) {
      document.getElementById(focusAfter.current)?.focus();
    }
    focusAfter.current = null;
  }, [tasks]);
  const focusNext = useCallback((id: string) => {
    focusAfter.current = id;
  }, []);

  /** Pinta el movimiento y lo envía. Devuelve adónde iba si se rechazó porque está bloqueada; `null`
   * en cualquier otro caso. */
  const runMove = useCallback(
    async (taskId: string, plan: MovePlan, focusId: string | undefined, check: BlockedCheck) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueryData<TaskList>(queryKey);
      const card = before?.tasks.find((task) => task.id === taskId);
      if (before === undefined || card === undefined) return null;
      const target = plan(before, card);
      if (target === null) return null;
      const { columnId, afterTaskId } = target;
      const after = applyMove(before, card, target);
      ownMove.current = true;
      queryClient.setQueryData<TaskList>(queryKey, { ...before, tasks: after.tasks });
      if (focusId !== undefined) focusAfter.current = focusId;
      try {
        await sendInTurn(taskId, () =>
          moveTask({
            taskId,
            columnId,
            ...(afterTaskId === undefined ? {} : { afterTaskId }),
            ...check,
          }),
        );
        // Al releer puede quedar más allá de lo que se enseña y llevarse el foco: va a su columna, a un
        // control que no es otra tarjeta, para que repetir el atajo no mueva la que ocupa su sitio.
        if (focusId !== undefined) focusAfter.current = ids.newTask(columnId);
        const column = before.columns.find((c) => c.id === columnId);
        const siblings = after.tasks.filter((task) => task.columnId === columnId);
        const where = { key: card.key, column: column?.name ?? "" };
        // Con tarjetas suyas sin mostrar, la posición no se conoce.
        announce(
          (column?.hidden ?? 0) > 0
            ? t("movedShort", where)
            : t("moved", {
                ...where,
                position: siblings.indexOf(after.moved) + 1,
                total: siblings.length,
              }),
        );
      } catch (error) {
        queryClient.setQueryData<TaskList>(queryKey, before);
        if (focusId !== undefined) focusAfter.current = focusId;
        if (reasonOf(error) === TASK_BLOCKED) return { columnId, key: card.key };
        if (apiError(error).code === "NOT_FOUND") {
          // La tarea, la columna o la tarjeta de referencia ya no están: reintentar lo mismo no
          // sirve; si había referencia, se suelta de nuevo con el tablero al día.
          const beside = typeof afterTaskId === "string" && afterTaskId !== "next";
          toast({ message: t(beside ? "movePlaceGone" : "moveGone", { key: card.key }) });
        } else {
          toast({
            message: t("moveFailed", { key: card.key }),
            // A la cola, como cualquier otro movimiento.
            action: { label: t("retry"), run: () => void retry.current(taskId, plan, focusId) },
          });
        }
      } finally {
        await queryClient.invalidateQueries({ queryKey });
        // Sigue ahí, con su foco. Si no se pudo releer, aún no se sabe: lo dirá la próxima lectura.
        const now = queryClient.getQueryState<TaskList>(queryKey);
        const kept = now?.data?.tasks.some((task) => task.id === taskId) === true;
        if (kept && !now.isInvalidated) focusAfter.current = null;
      }
      return null;
    },
    [announce, ids, moveTask, queryClient, queryKey, t, toast],
  );

  const moveCard: MoveCard = useCallback(
    async (taskId, plan, focusId) => {
      let check: BlockedCheck | null = { ifBlocked: "reject" };
      let next = plan;
      while (check !== null) {
        const asked: BlockedCheck = check;
        const wanted = next;
        const blocked = await enqueue(async () => {
          // Desde antes de pintarlo hasta que se relee: nada ajeno lo deshace en pantalla.
          const release = holdRefresh();
          try {
            return await runMove(taskId, wanted, focusId, asked);
          } finally {
            release();
          }
        });
        if (blocked === null) return;
        // Fuera de la cola: mientras se contesta, el tablero sigue vivo.
        check = await confirm({ id: taskId, key: blocked.key }, focusId);
        next = confirmed(blocked.columnId, plan);
      }
    },
    [confirm, enqueue, runMove],
  );
  useEffect(() => {
    retry.current = moveCard;
  }, [moveCard]);

  return { moveCard, send, focusNext, ownMove, dialog };
}
