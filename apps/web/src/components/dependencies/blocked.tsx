"use client";

// Una tarea bloqueada (FLUJO §23): el candado con quién la bloquea, y la pregunta antes de darla por
// hecha. Solo se nombran las que quien mira puede leer. Es un aviso: nada impide moverla.
import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useId, useMemo, useRef, useState } from "react";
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

/** ¿Se pregunta antes de pasarla a esa columna? */
export const asksFirst = (
  task: { blockedBy: readonly string[] },
  column: { category: string } | undefined,
): boolean => column?.category === "done" && task.blockedBy.length > 0;

/** Pregunta antes de pasar una tarea bloqueada a una columna de hechas. */
export function useBlockedConfirm(): {
  /** `false` si se deja donde está. `returnTo`: el control que recupera el foco tras contestar. */
  confirm: (
    task: Blocked,
    column: { category: string } | undefined,
    returnTo?: string,
  ) => Promise<boolean>;
  dialog: ReactNode;
} {
  const [asking, setAsking] = useState<(Blocked & { answer: (yes: boolean) => void }) | null>(null);
  const confirm = useCallback(
    (task: Blocked, column: { category: string } | undefined, returnTo?: string) =>
      !asksFirst(task, column)
        ? Promise.resolve(true)
        : new Promise<boolean>((resolve) => {
            const answer = (yes: boolean) => {
              setAsking(null);
              if (returnTo !== undefined) focusAfterClose(returnTo);
              resolve(yes);
            };
            setAsking({ key: task.key, blockedBy: task.blockedBy, answer });
          }),
    [],
  );
  const dialog = useMemo(
    () => (asking === null ? null : <BlockedDialog task={asking} onAnswer={asking.answer} />),
    [asking],
  );
  return { confirm, dialog };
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
        <p id={`${id}-aviso`}>{t("confirmText", { keys: task.blockedBy.join(", ") })}</p>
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
