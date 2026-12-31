"use client";

// Salir de un workspace, con confirmación (FLUJO §5 y §16). En Ajustes › General y, para un guest, en
// «Compartido conmigo». Lleva la clave: dos workspaces pueden llamarse igual.
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useHydrated } from "../account/use-hydrated";
import { useTRPC } from "../api/trpc";
import { Button } from "../ui/button";
import { useFocusReturn } from "../ui/use-focus-return";

interface Leavable {
  workspaceId: string;
  name: string;
  key: string;
}

export function LeaveWorkspace({ workspace }: { workspace: Leavable }) {
  const { workspaceId, name, key } = workspace;
  const t = useTranslations("leave");
  const trpc = useTRPC();
  const hydrated = useHydrated();
  const id = useId();
  const [state, setState] = useState<"idle" | "confirming" | "leaving" | "failed">("idle");
  const leave = useMutation(trpc.workspaces.leave.mutationOptions());
  const focus = useFocusReturn(state);
  const stay = useRef<HTMLButtonElement>(null);
  // Al pedir confirmación, el foco va a lo que no le saca.
  useEffect(() => {
    if (state === "confirming") stay.current?.focus();
  }, [state]);

  async function onLeave() {
    setState("leaving");
    try {
      await leave.mutateAsync({ workspaceId });
      // El inicio decide adónde ir sin este workspace. Al volver atrás no se repite esta página.
      window.location.replace("/");
    } catch {
      focus.cancelled(id);
      setState("failed");
    }
  }

  if (state === "confirming" || state === "leaving") {
    return (
      <div className="flex flex-col gap-2">
        <p id={`${id}-aviso`} className="wrap-anywhere">
          {t("confirm", { name, key })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="destructive"
            aria-describedby={`${id}-aviso`}
            disabled={state === "leaving"}
            onClick={() => void onLeave()}
          >
            {state === "leaving" ? t("leaving") : t("yes")}
          </Button>
          <Button
            ref={stay}
            variant="secondary"
            aria-describedby={`${id}-aviso`}
            disabled={state === "leaving"}
            onClick={() => {
              focus.cancelled(id);
              setState("idle");
            }}
          >
            {t("no")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        id={id}
        variant="secondary"
        className="wrap-anywhere"
        disabled={!hydrated}
        onClick={() => setState("confirming")}
      >
        {t("action", { name, key })}
      </Button>
      <div aria-live="polite">
        {state === "failed" ? <FormMessage kind="error">{t("failed")}</FormMessage> : null}
      </div>
    </div>
  );
}
