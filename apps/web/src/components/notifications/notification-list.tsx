"use client";

// La lista de avisos (FLUJO §19): quién hizo qué y dónde, los últimos primero. Abrir uno lo marca como
// leído; también se marcan uno a uno o todos los que se ven. Llegan en vivo, como el contador.
import type { NotificationView } from "@foco/core";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { projectPath, taskPath } from "../shell/paths";
import { Button } from "../ui/button";
import { When } from "../ui/when";

const pathOf = ({ resource }: NotificationView) =>
  resource.type === "task"
    ? taskPath(resource.key)
    : projectPath(resource.workspaceSlug, resource.slug);

function Row({
  one,
  timeZone,
  onRead,
}: {
  one: NotificationView;
  timeZone: string;
  onRead: () => void;
}) {
  const t = useTranslations("notifications");
  const { resource } = one;
  const name = resource.type === "task" ? resource.title : resource.name;
  return (
    <li
      className={`border-border flex items-center rounded-surface border ${one.read ? "" : "bg-card"}`}
    >
      <Link
        href={pathOf(one)}
        prefetch={false}
        onClick={onRead}
        className="hover:bg-muted flex min-h-12 min-w-0 flex-1 flex-col gap-1 rounded-surface p-3"
      >
        <span className="flex items-center gap-2 text-sm">
          {one.read ? null : (
            <>
              <span aria-hidden="true" className="bg-primary size-2 shrink-0 rounded-full" />
              <span className="sr-only">{t("isUnread")}</span>
            </>
          )}
          <span className="min-w-0 wrap-anywhere">
            {one.actorName === null ? (
              <span>
                {t(
                  one.client === "automation"
                    ? "automation"
                    : one.client === "system"
                      ? "foco"
                      : "someone",
                )}
              </span>
            ) : (
              <bdi data-user-content>{one.actorName}</bdi>
            )}{" "}
            {one.columnName === null ? (
              <span>{t(`did.${one.kind}`)}</span>
            ) : (
              <>
                <span>{t("movedTo")}</span> <bdi data-user-content>{one.columnName}</bdi>
              </>
            )}
          </span>
        </span>
        <span className="wrap-anywhere" data-user-content>
          {resource.type === "task" ? (
            <>
              <span className="text-muted-foreground font-mono text-xs">{resource.key}</span>{" "}
            </>
          ) : null}
          <bdi className={one.read ? "" : "font-semibold"}>{name}</bdi>
        </span>
        <When at={one.createdAt} timeZone={timeZone} />
      </Link>
      {one.read ? null : (
        <button
          type="button"
          aria-label={t("markReadOf", { name })}
          title={t("markRead")}
          onClick={(event) => {
            // El botón va a desaparecer: el foco se queda en su aviso.
            event.currentTarget.parentElement?.querySelector("a")?.focus();
            onRead();
          }}
          className="text-muted-foreground hover:bg-muted hover:text-foreground mr-1 inline-flex size-11 shrink-0 items-center justify-center rounded-control"
        >
          <Check aria-hidden="true" className="size-5" />
        </button>
      )}
    </li>
  );
}

export function NotificationList() {
  const t = useTranslations("notifications");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const query = useInfiniteQuery(
    trpc.notifications.list.infiniteQueryOptions(
      {},
      {
        getNextPageParam: (page) => page.before,
        refetchOnMount: "always",
        refetchOnWindowFocus: "always",
      },
    ),
  );
  // La cuenta la lleva el servidor: tras marcar se vuelve a leer, también el contador.
  const settled = {
    onSuccess: () => queryClient.invalidateQueries(trpc.notifications.pathFilter()),
  };
  const markRead = useMutation(trpc.notifications.markRead.mutationOptions(settled));
  const markAll = useMutation(trpc.notifications.markAllRead.mutationOptions(settled));
  const { data } = query;
  // Puede quedar alguno sin leer en lo que aún no se ha cargado: lo dice el contador.
  const { data: unread } = useQuery(trpc.notifications.unread.queryOptions());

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
  const all = data.pages.flatMap((page) => page.notifications);
  const newest = all[0];
  if (newest === undefined) return <p className="text-muted-foreground">{t("empty")}</p>;
  const idle = markAll.isPending || (all.every((one) => one.read) && (unread ?? 0) === 0);
  return (
    <>
      <Button
        variant="secondary"
        className="self-start"
        aria-disabled={idle}
        onClick={() => {
          if (!idle) markAll.mutate({ upTo: newest.notificationId });
        }}
      >
        {t("markAll")}
      </Button>
      {markRead.isError || markAll.isError ? (
        <FormMessage kind="error">{t("markFailed")}</FormMessage>
      ) : null}
      <ul aria-label={t("title")} className="flex flex-col gap-2">
        {all.map((one) => (
          <Row
            key={one.notificationId}
            one={one}
            timeZone={data.pages[0]!.timeZone}
            onRead={() => {
              if (!one.read) markRead.mutate({ notificationId: one.notificationId });
            }}
          />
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
