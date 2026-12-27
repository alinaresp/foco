"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";

const MINUTE = 60_000;
const WEEK = 7 * 24 * 60 * MINUTE;

/** Hace cuánto, o la fecha si ya pasó una semana. */
export function When({ at, timeZone }: { at: string; timeZone: string }) {
  const t = useTranslations("when");
  const format = useFormatter();
  const now = useNow({ updateInterval: MINUTE });
  const date = new Date(at);
  const age = now.getTime() - date.getTime();
  const full = format.dateTime(date, { dateStyle: "long", timeStyle: "short", timeZone });
  return (
    <time dateTime={at} title={full} className="text-muted-foreground text-sm" data-user-content>
      {age < MINUTE
        ? t("now")
        : age < WEEK
          ? format.relativeTime(date, now)
          : format.dateTime(date, { dateStyle: "medium", timeZone })}
    </time>
  );
}
