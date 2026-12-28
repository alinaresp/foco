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

/** Se preguntó y se dejó donde estaba: no es un fallo. */
export const DECLINED = "declined";

/** Va con el cambio para que el servidor lo rechace si antes hay que preguntar. */
export type BlockedCheck = { ifBlocked?: "reject" };
/** La razón con la que lo rechaza. */
export const TASK_BLOCKED = "task_blocked";

interface Question extends Blocked {
  id: number;
  answer: (yes: boolean) => void;
}

/** Pregunta antes de pasar una tarea bloqueada a una columna de hechas. Si hace falta lo dice el
 * servidor al recibir el cambio: lo que se ve aquí puede estar atrasado. */
export function useBlockedConfirm(): {
  /** Tras rechazarse, con qué se manda otra vez; `null` si se deja. Nada espera en ninguna cola mientras
   * se contesta. `returnTo`: el control que recupera el foco. */
  confirm: (task: { id: string; key: string }, returnTo?: string) => Promise<BlockedCheck | null>;
  /** Envía el cambio, preguntando si hace falta. La razón, como en `Save`; `DECLINED` si se deja. */
  sendAsking: (
    task: { id: string; key: string },
    send: (check: BlockedCheck) => Promise<string | null>,
    returnTo?: string,
  ) => Promise<string | null>;
  dialog: ReactNode;
} {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  /** Se contestan de una en una, en el orden en que llegaron. */
  const [questions, setQuestions] = useState<readonly Question[]>([]);
  const waiting = useRef(new Set<Question>());
  const count = useRef(0);
  // Sin pantalla no hay quien conteste: se dejan donde están.
  const alive = useRef(false);
  useEffect(() => {
    const open = waiting.current;
    alive.current = true;
    return () => {
      alive.current = false;
      for (const question of open) question.answer(false);
    };
  }, []);
  const confirm = useCallback(
    async (task: { id: string; key: string }, returnTo?: string): Promise<BlockedCheck | null> => {
      let blockedBy: string[] = [];
      try {
        const { dependencies } = await queryClient.fetchQuery({
          ...trpc.tasks.get.queryOptions({ taskId: task.id }),
          staleTime: 0,
        });
        blockedBy = dependencies
          .filter((other) => other.relation === "blocked_by" && !other.done)
          .map((other) => other.key);
      } catch (error) {
        // Ya no existe para quien mira: no hay nada que preguntar. Se manda igual, y el servidor lo dirá.
        if (apiError(error).code === "NOT_FOUND") return { ifBlocked: "reject" };
      }
      if (!alive.current) return null;
      const yes = await new Promise<boolean>((resolve) => {
        const question: Question = {
          id: (count.current += 1),
          key: task.key,
          blockedBy,
          answer: (answered) => {
            waiting.current.delete(question);
            setQuestions((all) => all.filter((one) => one !== question));
            if (alive.current && returnTo !== undefined) focusAfterClose(returnTo);
            resolve(answered);
          },
        };
        waiting.current.add(question);
        setQuestions((all) => [...all, question]);
      });
      return yes ? {} : null;
    },
    [queryClient, trpc],
  );
  const sendAsking = useCallback(
    async (
      task: { id: string; key: string },
      send: (check: BlockedCheck) => Promise<string | null>,
      returnTo?: string,
    ) => {
      let check: BlockedCheck | null = { ifBlocked: "reject" };
      while (check !== null) {
        const reason = await send(check);
        if (reason !== TASK_BLOCKED) return reason;
        check = await confirm(task, returnTo);
      }
      return DECLINED;
    },
    [confirm],
  );
  const question = questions[0];
  const dialog = useMemo(
    () =>
      question === undefined ? null : (
        <BlockedDialog key={question.id} task={question} onAnswer={question.answer} />
      ),
    [question],
  );
  return { confirm, sendAsking, dialog };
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
            ? t("confirmUnknown")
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
