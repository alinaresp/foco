"use client";

// `/ajustes/notificaciones` (FLUJO §19): qué llega también por email. En la app se avisa siempre.
import {
  type EmailPreferences,
  type EmailPreferencesChange,
  NOTIFICATION_KINDS,
} from "@foco/core/notification-forms";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { Button } from "../ui/button";
import { HydratedFields } from "../ui/hydrated-fields";

export function NotificationSettingsForm({ initial }: { initial: EmailPreferences }) {
  const t = useTranslations("notificationSettings");
  const update = useMutation(useTRPC().notifications.updateSettings.mutationOptions());
  /** Lo último que dijo el servidor: solo se envía lo que se cambió, para no deshacer lo que otra
   * pestaña guardara entretanto. */
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState(initial);
  const [result, setResult] = useState<"saved" | "failed" | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (update.isPending) return;
    setResult(null);
    const changes: EmailPreferencesChange = {};
    for (const kind of NOTIFICATION_KINDS) {
      if (values[kind] !== saved[kind]) changes[kind] = values[kind];
    }
    update.mutate(changes, {
      onSuccess: (settings) => {
        setSaved(settings);
        // Lo que se tocó mientras viajaba se conserva: aún no está guardado.
        setValues((now) => {
          const next = { ...settings };
          for (const kind of NOTIFICATION_KINDS) {
            if (now[kind] !== values[kind]) next[kind] = now[kind];
          }
          return next;
        });
        setResult("saved");
      },
      onError: () => setResult("failed"),
    });
  }

  return (
    <form method="post" noValidate onSubmit={submit} className="flex max-w-xl flex-col gap-4">
      <p className="text-muted-foreground">{t("intro")}</p>
      <HydratedFields>
        <fieldset className="flex flex-col">
          <legend className="font-semibold">{t("byEmail")}</legend>
          {NOTIFICATION_KINDS.map((kind) => (
            <label key={kind} className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="size-5 shrink-0"
                checked={values[kind]}
                onChange={(event) => {
                  setValues({ ...values, [kind]: event.target.checked });
                  setResult(null);
                }}
              />
              {t(`kind.${kind}`)}
            </label>
          ))}
        </fieldset>
      </HydratedFields>
      {result === null ? null : (
        <FormMessage kind={result === "saved" ? "info" : "error"}>{t(result)}</FormMessage>
      )}
      <Button type="submit" className="self-start" aria-disabled={update.isPending}>
        {t(update.isPending ? "saving" : "save")}
      </Button>
    </form>
  );
}
