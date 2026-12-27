"use client";

// Una tarea bloqueada (FLUJO §23): el candado con quién la bloquea, y la pregunta antes de darla por
// hecha. Solo se nombran las que quien mira puede leer. Es un aviso: nada impide moverla.
import { useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { apiError } from "../api/errors";
import { useTRPC } from "../api/trpc";
import { Button } from "../ui/button";
import { closeModal } from "../ui/exit";
import { focusAfterClose } from "../ui/focus-soon";
import { sheetClass, useModal } from "../ui/use-modal";
import { Declined } from "./declined";

/** El candado y la primera que la bloquea, con cuántas más. */
export function BlockedMark({ keys }: { keys: readonly string[] }) {
  const t = useTranslations("dependencies");
  if (keys.length === 0) return null;
  return (
    <span className="text-muted-foreground inline-flex min-w-0 items-center gap-1 text-xs">
      <Lock aria-hidden="true" className="size-4 shrink-0" />
      <span className="sr-only">{t("blockedBy", { keys: keys.join(", ") })}</span>
      <span aria-hidden="true" className="truncate font-mono tabular-nums" data-user-content>
        {keys.length === 1 ? keys[0] : `${keys[0]} +${keys.length - 1}`}
      </span>
    </span>
  );
}

interface Blocked {
  key: string;
  blockedBy: readonly string[];
}

/** Va con el cambio para que el servidor lo rechace si antes hay que preguntar. */
export type BlockedCheck = { ifBlocked?: "reject" };

/** Pregunta antes de pasar una tarea bloqueada a una columna de hechas. Si hace falta lo dice el
 * servidor al recibir el cambio: lo que se ve aquí puede estar atrasado. */
export function useBlockedConfirm(): {
  /** Envía el cambio y, si está bloqueada y se confirma, otra vez sin `ifBlocked`. Si se deja donde
   * está, lanza `Declined`. `returnTo`: el control que recupera el foco tras contestar. */
  guard: <T>(
    task: { id: string; key: string },
    send: (check: BlockedCheck) => Promise<T>,
    returnTo?: string,
  ) => Promise<T>;
  dialog: ReactNode;
} {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<(Blocked & { answer: (yes: boolean) => void }) | null>(null);
  // Sin pantalla no hay quien conteste, se vaya con la pregunta abierta o antes de hacerla: se deja
  // donde está, y lo que espera en la cola sigue.
  const alive = useRef(false);
  const pending = useRef<((yes: boolean) => void) | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      pending.current?.(false);
    };
  }, []);
  const ask = useCallback(({ key, blockedBy }: Blocked, returnTo?: string) => {
    if (!alive.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      pending.current = resolve;
      const answer = (yes: boolean) => {
        pending.current = null;
        setAsking(null);
        if (returnTo !== undefined) focusAfterClose(returnTo);
        resolve(yes);
      };
      setAsking({ key, blockedBy, answer });
    });
  }, []);
  const guard = useCallback(
    async <T,>(
      task: { id: string; key: string },
      send: (check: BlockedCheck) => Promise<T>,
      returnTo?: string,
    ): Promise<T> => {
      try {
        return await send({ ifBlocked: "reject" });
      } catch (error) {
        if (apiError(error).reason !== "task_blocked") throw error;
      }
      // Quién la bloquea; vacío si es a una subtarea suya, o si no se puede saber.
      const blockedBy = await queryClient
        .fetchQuery({ ...trpc.tasks.get.queryOptions({ taskId: task.id }), staleTime: 0 })
        .then(
          ({ dependencies }) =>
            dependencies
              .filter((other) => other.relation === "blocked_by" && !other.done)
              .map((other) => other.key),
          () => [],
        );
      if (!(await ask({ key: task.key, blockedBy }, returnTo))) throw new Declined();
      return send({});
    },
    [ask, queryClient, trpc],
  );
  const dialog = useMemo(
    () => (asking === null ? null : <BlockedDialog task={asking} onAnswer={asking.answer} />),
    [asking],
  );
  return { guard, dialog };
}

function BlockedDialog({ task, onAnswer }: { task: Blocked; onAnswer: (yes: boolean) => void }) {
  const t = useTranslations("dependencies");
  const id = useId();
  const yes = useRef(false);
  // El foco, en dejarla: Intro sin leer no la mueve.
  const dialog = useModal(
    useCallback(() => onAnswer(yes.current), [onAnswer]),
    "[data-cancel]",
  );
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-titulo`}
      aria-describedby={`${id}-aviso`}
      className={sheetClass}
    >
      <div className="flex flex-col gap-4">
        <h2 id={`${id}-titulo`} className="text-lg font-semibold">
          {t("confirmTitle", { key: task.key })}
        </h2>
        <p id={`${id}-aviso`}>
          {task.blockedBy.length === 0
            ? t("confirmSubtasks")
            : t("confirmText", { keys: task.blockedBy.join(", ") })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => {
              yes.current = true;
              closeModal(dialog.current);
            }}
          >
            {t("confirmYes")}
          </Button>
          <Button variant="ghost" data-cancel="" onClick={() => closeModal(dialog.current)}>
            {t("confirmNo")}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
