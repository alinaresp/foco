"use client";

// `/ajustes/notificaciones` (FLUJO §19): qué llega también por email. En la app se avisa siempre.
import {
  type EmailPreferences,
  type EmailPreferencesChange,
  NOTIFICATION_KINDS,
  type NotificationKind,
} from "@foco/core/notification-forms";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { Button } from "../ui/button";
import { HydratedFields } from "../ui/hydrated-fields";

export function NotificationSettingsForm({ initial }: { initial: EmailPreferences }) {
  const t = useTranslations("notificationSettings");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const update = useMutation(trpc.notifications.updateSettings.mutationOptions());
  /** Lo último que dijo el servidor. Se vuelve a leer cuando lo cambia otra pestaña (`useLiveShell`). */
  const options = trpc.notifications.settings.queryOptions();
  const { data: saved } = useQuery({
    ...options,
    initialData: initial,
    refetchOnMount: "always",
  });
  /** Lo que se ha tocado y no está guardado. Solo se envía esto, para no deshacer lo que otra pestaña
   * guardara entretanto. */
  const [touched, setTouched] = useState<EmailPreferencesChange>({});
  const checked = (kind: NotificationKind) => touched[kind] ?? saved[kind];
  const [result, setResult] = useState<"saved" | "failed" | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (update.isPending) return;
    setResult(null);
    const sent = touched;
    update.mutate(sent, {
      onSuccess: async (settings) => {
        // Una lectura de antes del cambio no puede pisarlo.
        await queryClient.cancelQueries({ queryKey: options.queryKey });
        queryClient.setQueryData(options.queryKey, settings);
        // Y si la respuesta tardó, otra pestaña pudo guardar algo después.
        void queryClient.invalidateQueries({ queryKey: options.queryKey });
        // Lo que se tocó mientras viajaba se conserva: aún no está guardado.
        setTouched((now) => {
          const next = { ...now };
          for (const kind of NOTIFICATION_KINDS) {
            if (next[kind] === sent[kind]) delete next[kind];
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
                checked={checked(kind)}
                onChange={(event) => {
                  setTouched({ ...touched, [kind]: event.target.checked });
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
