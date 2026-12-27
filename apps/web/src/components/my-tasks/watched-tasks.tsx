"use client";

// «Observadas con actividad reciente», el último grupo de Mis tareas (FLUJO §6): las que observo y en las
// que otra persona ha hecho algo hace poco, con lo último que pasó. Vacío, no aparece.
import { wsChannel } from "@foco/core/realtime-protocol";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useMemo } from "react";
import { useTRPC } from "../api/trpc";
import { useChannels } from "../realtime/realtime-provider";
import { refreshQueries } from "../realtime/refresh-queries";
import { taskPath } from "../shell/paths";
import { Foldable } from "./foldable";
import { When } from "../ui/when";

export function WatchedTasks({ workspaceId }: { workspaceId: string }) {
  const t = useTranslations("myTasks");
  const activity = useTranslations("activity");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    ...trpc.tasks.watched.queryOptions({ workspaceId }),
    refetchOnWindowFocus: true,
  });
  const refresh = useMemo(
    () => refreshQueries(queryClient, trpc.tasks.watched.pathFilter()),
    [queryClient, trpc],
  );
  // Lo demás de la tarea ya lo relee la lista de arriba, que comparte su prefijo.
  useChannels([wsChannel(workspaceId)], {
    event: (event) => {
      if (event.type.startsWith("comment.")) refresh();
    },
  });
  if (data === undefined || data.tasks.length === 0) return null;
  return (
    <section aria-label={t("watched")} className="appear flex flex-col gap-2">
      <Foldable title={t("watched")}>
        <ul className="w-full border-border bg-card divide-border divide-y rounded-surface border">
          {data.tasks.map(({ taskId, key, title, last }) => (
            <li key={taskId}>
              <Link
                href={taskPath(key)}
                prefetch={false}
                className="hover:bg-muted flex min-h-12 flex-col justify-center gap-1 px-3 py-2"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span className="text-muted-foreground font-mono text-xs" data-user-content>
                    {key}
                  </span>
                  <span className="min-w-0 flex-1 truncate" dir="auto" data-user-content>
                    {title}
                  </span>
                </span>
                <span className="text-sm wrap-anywhere">
                  {last.actorName === null ? (
                    <span>
                      {activity(
                        last.client === "automation"
                          ? "automation"
                          : last.client === "system"
                            ? "foco"
                            : "someone",
                      )}
                    </span>
                  ) : (
                    <bdi data-user-content>{last.actorName}</bdi>
                  )}{" "}
                  <span>{activity(`did.${last.kind}`)}</span>{" "}
                  <When at={last.at} timeZone={data.timeZone} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Foldable>
    </section>
  );
}
