"use client";

// Las ejecuciones de una regla, de la última a la primera: cómo acabó cada una, por qué y sobre qué tarea.
import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { taskPath } from "../shell/paths";
import { Button } from "../ui/button";
import { When } from "../ui/when";

/** Las razones de `core` que se explican; las demás, con un texto común. */
const REASONS = [
  "forbidden",
  "chain_too_long",
  "automation_invalid",
  "task_blocked",
  "column_not_found",
  "tag_not_found",
  "user_not_found",
  "too_many",
] as const;

export function RunsList({ automationId, name }: { automationId: string; name: string }) {
  const t = useTranslations("automations.runs");
  const trpc = useTRPC();
  const query = useInfiniteQuery(
    trpc.automations.runs.infiniteQueryOptions(
      { automationId },
      { getNextPageParam: (page) => page.before, refetchOnMount: "always" },
    ),
  );
  const { data } = query;
  if (data === undefined) {
    return query.isError ? (
      <div className="flex flex-col items-start gap-2">
        <FormMessage kind="error">{t("loadFailed")}</FormMessage>
        <Button variant="secondary" onClick={() => void query.refetch()}>
          {t("retry")}
        </Button>
      </div>
    ) : (
      <output className="text-muted-foreground">{t("loading")}</output>
    );
  }
  // Al releer, una nueva empuja a las demás, y una puede llegar en dos páginas.
  const runs = new Map(data.pages.flatMap((page) => page.runs).map((run) => [run.runId, run]));
  if (runs.size === 0) return <p className="text-muted-foreground">{t("empty")}</p>;
  return (
    <>
      <ul aria-label={t("title", { name })} className="flex flex-col">
        {[...runs.values()].map(({ runId, outcome, reason, task, createdAt }) => (
          <li
            key={runId}
            className="border-border flex flex-col gap-1 border-b py-2 text-sm last:border-b-0"
          >
            <p>
              <span className="font-semibold">{t(`outcome.${outcome}`)}</span>{" "}
              <When at={createdAt} timeZone={data.pages[0]!.timeZone} />
            </p>
            {reason === null ? null : (
              <p>{t(`reason.${REASONS.find((one) => one === reason) ?? "other"}`)}</p>
            )}
            {task === null ? (
              <p className="text-muted-foreground">{t("taskGone")}</p>
            ) : (
              <Link
                href={taskPath(task.key)}
                prefetch={false}
                className="text-link inline-flex min-h-11 min-w-11 items-center self-start underline wrap-anywhere"
              >
                <span data-user-content>
                  <span className="font-mono text-xs">{task.key}</span> <bdi>{task.title}</bdi>
                </span>
              </Link>
            )}
          </li>
        ))}
      </ul>
      {query.isFetchNextPageError ? (
        <FormMessage kind="error">{t("loadFailed")}</FormMessage>
      ) : null}
      {query.hasNextPage ? (
        <Button
          variant="secondary"
          className="self-start"
          aria-disabled={query.isFetching}
          onClick={() => {
            if (!query.isFetching) void query.fetchNextPage();
          }}
        >
          {t("older")}
        </Button>
      ) : null}
    </>
  );
}
