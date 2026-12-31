"use client";

// Lo que se pregunta antes de borrar un tag: en cuántas tareas está. Se cuenta al preguntar, no con cada
// tarea que se abre, y hasta que no se sabe no se puede borrar.
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useTRPC } from "../api/trpc";
import { InlineConfirm } from "../ui/inline-confirm";
import type { PickRemoval } from "./check-picker";

export function TagRemoval({ option: { id: tagId, name }, onYes, ...props }: PickRemoval) {
  const t = useTranslations("task");
  const trpc = useTRPC();
  const { data, isFetching, isError, refetch } = useQuery(
    trpc.tags.usage.queryOptions(
      { tagId }, // Sin conexión falla en vez de esperar: así se ofrece contar otra vez.
      { staleTime: 0, gcTime: 0, networkMode: "always" },
    ),
  );
  const failed = isError && !isFetching;
  const ready = data !== undefined && !isFetching && !isError;
  return (
    <InlineConfirm
      {...props}
      yes={t("deleteTagYes")}
      no={t("deleteTagNo")}
      ready={ready}
      onYes={() => {
        if (data !== undefined) onYes(data.tasks);
      }}
      {...(failed ? { retry: { label: t("deleteTagRetry"), onRetry: () => void refetch() } } : {})}
    >
      {ready
        ? t("deleteTagAsk", { name, count: data.tasks })
        : t(failed ? "deleteTagUncounted" : "deleteTagCounting", { name })}
    </InlineConfirm>
  );
}
