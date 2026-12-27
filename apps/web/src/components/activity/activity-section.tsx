"use client";

// La actividad de un proyecto o de una tarea, plegada: se lee al abrirla.
import type { ChannelName } from "@foco/core/realtime-protocol";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useState } from "react";
import { Button } from "../ui/button";
import { useHydrated } from "../account/use-hydrated";
import { ActivityList, type ActivityOf } from "./activity-list";

export function ActivitySection({
  of,
  channels,
  children,
}: {
  of: ActivityOf;
  channels: readonly ChannelName[];
  /** El título, del nivel que toque donde esté. */
  children: ReactNode;
}) {
  const t = useTranslations("activity");
  const id = useId();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={t("title")} className="flex flex-col items-start gap-2">
      {children}
      <Button
        variant="secondary"
        disabled={!hydrated}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {t(open ? "hide" : "show")}
      </Button>
      <div id={id} className="flex w-full flex-col gap-2">
        {open ? <ActivityList of={of} channels={channels} /> : null}
      </div>
    </section>
  );
}
