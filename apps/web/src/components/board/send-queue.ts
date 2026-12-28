"use client";

// Cola de envíos de una pantalla: cada cambio sale cuando el anterior ha terminado, así un movimiento
// pendiente llega antes de que su tarea se vaya a la papelera o a otro tablero.
import { useCallback, useRef } from "react";
import { reasonOf, type Send, sendInTurn } from "../task/use-task";

/** Pone un trabajo tras los anteriores y devuelve lo que dé. Uno que falla no para la cola. */
export type Enqueue = <T>(job: () => Promise<T>) => Promise<T>;
/** Como `Save`, para una tarea concreta. */
export type SendQueue = (taskId: string, send: Send) => Promise<string | null>;

export function useQueue(): Enqueue {
  const last = useRef<Promise<unknown>>(Promise.resolve());
  return useCallback((job) => {
    const done = last.current.then(job);
    last.current = done.catch(() => undefined);
    return done;
  }, []);
}

/** Envía cambios de tareas por una cola que también lleva otros trabajos. */
export function useSendThrough(enqueue: Enqueue): SendQueue {
  return useCallback(
    (taskId, send) =>
      enqueue(async () => {
        try {
          await sendInTurn(taskId, send);
          return null;
        } catch (error) {
          return reasonOf(error);
        }
      }),
    [enqueue],
  );
}

export const useSendQueue = (): SendQueue => useSendThrough(useQueue());
