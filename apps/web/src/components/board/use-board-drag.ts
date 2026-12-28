"use client";

// El arrastre visto desde el tablero: adónde va lo que se suelta y qué espera mientras tanto. Lo de
// cada tarjeta y cada columna, en drag.tsx.
import { monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";
import { useQueryClient } from "@tanstack/react-query";
import { type RefObject, useEffect } from "react";
import { useTRPC } from "../api/trpc";
import { holdRefresh } from "../realtime/refresh";
import { useRefreshTasks } from "../realtime/use-live";
import { dropPlace, isCardDrag } from "./drag";
import { dropPlan } from "./move-plan";
import type { MoveCard } from "./use-board-moves";

export function useBoardDrag({
  scroller,
  instance,
  enabled,
  moveCard,
}: {
  scroller: RefObject<HTMLElement | null>;
  /** Este tablero montado: solo atiende a sus tarjetas. */
  instance: symbol;
  enabled: boolean;
  moveCard: MoveCard;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const refreshTasks = useRefreshTasks();

  useEffect(() => {
    const element = scroller.current;
    if (element === null || !enabled) return;
    return combine(
      autoScrollForElements({
        element,
        canScroll: ({ source }) => isCardDrag(source.data, instance),
      }),
      monitorForElements({
        canMonitor: ({ source }) => isCardDrag(source.data, instance),
        onDrop: ({ source, location }) => {
          const place = dropPlace(location.current.dropTargets);
          const taskId = source.data.taskId as string;
          if (place === null || place.card?.taskId === taskId) return;
          void moveCard(taskId, dropPlan(place.columnId, place.card));
        },
      }),
    );
  }, [enabled, instance, moveCard, scroller]);

  // Las tarjetas no se mueven bajo el puntero mientras se arrastra una. En su propio efecto: el de
  // arriba se rehace si cambian los permisos a mitad del arrastre, y soltaría lo retenido.
  useEffect(() => {
    const element = scroller.current;
    const tasks = trpc.tasks.pathFilter();
    let release: (() => void) | null = null;
    let interrupted = false;
    const settle = () => {
      release?.();
      release = null;
      if (interrupted) refreshTasks();
      interrupted = false;
    };
    const stop = monitorForElements({
      canMonitor: ({ source }) => isCardDrag(source.data, instance),
      onDragStart: () => {
        release ??= holdRefresh();
        // El ajuste a columna del móvil frenaría el desplazamiento automático del arrastre.
        element?.setAttribute("data-dragging", "");
        // Una lectura que ya viajaba llegaría a mitad del arrastre: se repite al soltar.
        if (queryClient.isFetching(tasks) === 0) return;
        interrupted = true;
        void queryClient.cancelQueries(tasks);
      },
      // Tras soltar: si se movió algo, su envío ya retiene por su cuenta.
      onDrop: () => {
        element?.removeAttribute("data-dragging");
        setTimeout(settle);
      },
    });
    return () => {
      stop();
      settle();
    };
  }, [instance, queryClient, refreshTasks, scroller, trpc]);
}
