"use client";

// Los textos que añade el Markdown pintado, del catálogo.
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import type { MarkdownLabels } from "./markdown";

export function useMarkdownLabels(): MarkdownLabels {
  const t = useTranslations("task.markdown");
  return useMemo(
    () => ({
      footnotes: t("footnotes"),
      back: t("back"),
      done: t("done"),
      pending: t("pending"),
    }),
    [t],
  );
}
