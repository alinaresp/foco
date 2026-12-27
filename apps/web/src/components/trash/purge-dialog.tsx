"use client";

// Confirmar «Eliminar para siempre» (FLUJO §11): nombra la tarea y dice qué se va con ella.
import type { TrashedTask } from "@foco/core";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { Button } from "../ui/button";
import { closeModal } from "../ui/exit";
import { sheetClass, useModal } from "../ui/use-modal";

/** `gone`: ya no existe para quien mira. `changed`: ya no es lo que se confirmó, y repetirlo no sirve. */
export type PurgeResult = "purged" | "gone" | "changed" | "failed";

export function PurgeDialog({
  task,
  gone,
  onPurge,
  onClose,
}: {
  task: TrashedTask;
  /** Ha dejado de estar en su papelera: se cierra, porque quizá ya no pueda ver ni su título. */
  gone: boolean;
  onPurge: () => Promise<PurgeResult>;
  onClose: () => void;
}) {
  const t = useTranslations("trash");
  const id = useId();
  // El foco, en «Cancelar»: Intro sin leer no elimina nada.
  const dialog = useModal(onClose, "[data-cancel]");
  const [state, setState] = useState<"idle" | "sending" | "changed" | "failed">("idle");
  const sending = state === "sending";
  useEffect(() => {
    if (gone) closeModal(dialog.current);
  }, [gone, dialog]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-titulo`}
      aria-describedby={`${id}-aviso`}
      className={sheetClass}
      onCancel={(event) => {
        if (sending) event.preventDefault();
      }}
    >
      <div className="flex flex-col gap-4">
        <h2 id={`${id}-titulo`} className="text-lg font-semibold">
          {t("purgeTitle", { key: task.key })}
        </h2>
        <p className="wrap-anywhere" dir="auto" data-user-content>
          {task.title}
        </p>
        <p id={`${id}-aviso`}>{t("purgeWarning")}</p>
        {state === "failed" || state === "changed" ? (
          <FormMessage kind="error">
            {t(state === "failed" ? "purgeFailed" : "purgeChanged")}
          </FormMessage>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="destructive"
            aria-disabled={sending || state === "changed"}
            onClick={() => {
              if (sending || state === "changed") return;
              setState("sending");
              void onPurge().then((result) => {
                if (result === "purged" || result === "gone") closeModal(dialog.current);
                else setState(result);
              });
            }}
          >
            {t(sending ? "purging" : "purge")}
          </Button>
          <Button
            variant="ghost"
            data-cancel=""
            aria-disabled={sending}
            onClick={() => {
              if (!sending) closeModal(dialog.current);
            }}
          >
            {t("cancel")}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
