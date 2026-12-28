"use client";

// La bitácora (FLUJO §21): quién hizo qué, cuándo y desde qué cliente, lo último primero. La misma lista
// para un workspace, un proyecto o una tarea; se pone al día con lo que pasa por sus canales.
import type { ActivityEntry } from "@foco/core";
import type { ChannelName } from "@foco/core/realtime-protocol";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { Fragment, useMemo } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { useChannels } from "../realtime/realtime-provider";
import { refreshQueries } from "../realtime/refresh-queries";
import { taskPath } from "../shell/paths";
import { reasonOf } from "../task/use-task";
import { Button } from "../ui/button";
import { When } from "../ui/when";

export type ActivityOf = { workspaceId: string } | { projectId: string } | { taskId: string };

const inlineLink = "text-link inline-flex min-h-11 min-w-11 items-center underline wrap-anywhere";

function Entry({ one, timeZone }: { one: ActivityEntry; timeZone: string }) {
  const t = useTranslations("activity");
  const { task, client, clientLabel } = one;
  const details = [...one.fields.map((field) => t(`field.${field}`)), ...one.details];
  const label = clientLabel === null || clientLabel === "" ? null : clientLabel;
  return (
    <li className="border-border flex flex-col gap-1 border-b py-3 last:border-b-0">
      <p className="wrap-anywhere text-sm">
        {one.actorName === null ? (
          <span>
            {t(client === "automation" ? "automation" : client === "system" ? "foco" : "someone")}
          </span>
        ) : (
          <bdi className="font-semibold" data-user-content>
            {one.actorName}
          </bdi>
        )}
        {client === "mcp" && label !== null ? (
          <>
            <span>{t("via")}</span> <bdi data-user-content>{label}</bdi>
          </>
        ) : null}{" "}
        <span>{t(`did.${one.kind}`)}</span>
        {details.length === 0 ? null : (
          <span data-user-content>
            {": "}
            {details.map((detail, at) => (
              <Fragment key={at}>
                {at === 0 ? "" : ", "}
                <bdi>{detail}</bdi>
              </Fragment>
            ))}
          </span>
        )}
      </p>
      {task === null ? null : (
        <p className="wrap-anywhere text-sm">
          {task.purged ? (
            <>
              <span data-user-content>
                <span className="text-muted-foreground font-mono text-xs">{task.key}</span>{" "}
                <bdi>{task.title}</bdi>
              </span>{" "}
              <span className="text-muted-foreground">{t("purged")}</span>
            </>
          ) : (
            <Link href={taskPath(task.key)} prefetch={false} className={inlineLink}>
              <span data-user-content>
                <span className="font-mono text-xs">{task.key}</span> <bdi>{task.title}</bdi>
              </span>
            </Link>
          )}
        </p>
      )}
      <p className="text-muted-foreground flex flex-wrap gap-x-3 text-sm">
        <When at={one.createdAt} timeZone={timeZone} />
        <span>{t(`client.${client}`)}</span>
        {one.projectName === null || one.details.includes(one.projectName) ? null : (
          <bdi className="wrap-anywhere" data-user-content>
            {one.projectName}
          </bdi>
        )}
      </p>
    </li>
  );
}

export function ActivityList({
  of,
  channels,
}: {
  of: ActivityOf;
  channels: readonly ChannelName[];
}) {
  const t = useTranslations("activity");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const paged = {
    getNextPageParam: (page: { before: string | null }) => page.before,
    refetchOnMount: "always",
  } as const;
  const inWorkspace = useInfiniteQuery(
    trpc.activity.workspace.infiniteQueryOptions(
      { workspaceId: "workspaceId" in of ? of.workspaceId : "" },
      { ...paged, enabled: "workspaceId" in of },
    ),
  );
  const inProject = useInfiniteQuery(
    trpc.activity.project.infiniteQueryOptions(
      { projectId: "projectId" in of ? of.projectId : "" },
      { ...paged, enabled: "projectId" in of },
    ),
  );
  const inTask = useInfiniteQuery(
    trpc.activity.task.infiniteQueryOptions(
      { taskId: "taskId" in of ? of.taskId : "" },
      { ...paged, enabled: "taskId" in of },
    ),
  );
  const query = "workspaceId" in of ? inWorkspace : "projectId" in of ? inProject : inTask;
  const refresh = useMemo(
    () => refreshQueries(queryClient, trpc.activity.pathFilter()),
    [queryClient, trpc],
  );
  useChannels(channels, { event: refresh, resync: refresh, lost: refresh });
  const { data } = query;

  // Perdido el acceso, lo que ya se había leído tampoco se sigue mostrando.
  if (data === undefined || (query.isError && reasonOf(query.error) === "gone")) {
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
  // Al releer, algo nuevo empuja lo demás, y una entrada puede llegar en dos páginas.
  const all = new Map(
    data.pages.flatMap((page) => page.entries).map((entry) => [entry.eventId, entry]),
  );
  return (
    <>
      {all.size === 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul aria-label={t("title")} className="flex flex-col">
          {[...all.values()].map((one) => (
            <Entry key={one.eventId} one={one} timeZone={data.pages[0]!.timeZone} />
          ))}
        </ul>
      )}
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
