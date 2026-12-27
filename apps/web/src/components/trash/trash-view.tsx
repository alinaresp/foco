"use client";

// Vista de papelera (FLUJO §11): cada tarea con su clave, título, proyecto y cuándo se envió, la más
// reciente primero, «Restaurar» donde lo permite `restore` y «Eliminar para siempre» donde lo permite
// `purge`, que decide `core`. Si algo lo impide
// aunque se pueda escribir (el padre también está aquí, o el proyecto se archivó), se dice.
import type { TrashedTask, TrashList } from "@foco/core";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Trash2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { holdRefresh } from "../realtime/refresh";
import { taskPath } from "../shell/paths";
import { reasonOf } from "../task/use-task";
import { Button } from "../ui/button";
import { useToasts } from "../ui/toast";
import { PurgeDialog, type PurgeResult } from "./purge-dialog";

const REGION_ID = "papelera";
const idOf = (task: TrashedTask) => task.taskId;
const sameTask = (a: TrashedTask, b: TrashedTask) => a.taskId === b.taskId;
const linkId = (taskId: string) => `en-papelera-${taskId}`;

/** Nada tiene el foco, o lo tiene un botón de un diálogo ya cerrado, que el navegador tarda en soltar. */
function focusIsLost(): boolean {
  const active = document.activeElement;
  return (
    active === null || active === document.body || active.closest("dialog:not([open])") !== null
  );
}

export function TrashView({ workspaceId, initial }: { workspaceId: string; initial: TrashList }) {
  const t = useTranslations("trash");
  const format = useFormatter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { toast } = useToasts();
  const options = trpc.trash.list.infiniteQueryOptions(
    { workspaceId },
    {
      getNextPageParam: (page) => page.next,
      initialData: { pages: [initial], pageParams: [null] },
      // Se llena desde otras pantallas: al volver a esta, y a la ventana, se relee.
      refetchOnMount: "always",
      refetchOnWindowFocus: "always",
    },
  );
  const query = useInfiniteQuery(options);
  const { data, hasNextPage: more, isFetchingNextPage: loading } = query;
  // Cada página parte de la última fila de la anterior. Si entre medias se envió otra, una fila puede
  // llegar en dos.
  const tasks = [
    ...new Map(
      data.pages.flatMap((page) => page.tasks).map((task) => [task.taskId, task]),
    ).values(),
  ];
  const { timeZone } = data.pages[0] ?? initial;
  // Perdido el acceso, lo que ya se había leído tampoco se sigue mostrando.
  const denied = query.isError && reasonOf(query.error) === "gone";

  const purge = useMutation(trpc.tasks.purge.mutationOptions());
  const [purging, setPurging] = useState<TrashedTask | null>(null);
  const gone = purging !== null && !tasks.some((task) => sameTask(task, purging));
  /** Si ya se había enviado, lo que pasó lo dirá su respuesta. */
  const [sending, setSending] = useState(false);
  const goneUnsent = gone && !sending;
  useEffect(() => {
    if (goneUnsent) toast({ message: t("purgeGone") });
  }, [goneUnsent, toast, t]);
  /** La confirmación abierta: una respuesta que llega tarde no toca la siguiente. */
  const asked = useRef<object | null>(null);
  const opener = useRef<{ button: HTMLElement; taskId: string } | null>(null);
  const restore = useMutation(trpc.tasks.restore.mutationOptions());
  const [restoring, setRestoring] = useState<ReadonlySet<string>>(new Set());
  // Cuando la fila se va, el foco pasa a la siguiente o, si no queda ninguna, a la región; y tras
  // «Ver más», a la primera de las nuevas.
  const next = useRef<{ gone: string; ids: string[] } | null>(null);
  const seen = useRef<ReadonlySet<string> | null>(null);
  const asking = useRef(false);
  // No sale de la consulta: una relectura mientras se lee el mensaje lo quitaría.
  const [moreFailed, setMoreFailed] = useState(false);
  const showMore = async () => {
    if (asking.current) return;
    asking.current = true;
    setMoreFailed(false);
    // Una relectura a la vez cortaría esta petición, y esta a la que ya estuviera en camino.
    const release = holdRefresh();
    const before = query.isFetching ? (await query.refetch({ cancelRefetch: false })).data : data;
    const known = new Set((before ?? data).pages.flatMap((page) => page.tasks.map(idOf)));
    seen.current = known;
    const result = await query.fetchNextPage();
    release();
    asking.current = false;
    setMoreFailed(result.isError);
    // Sin filas nuevas (falló, o ya no quedaban) no hay adónde llevar el foco.
    const added = result.data?.pages.at(-1)?.tasks.some((task) => !known.has(task.taskId));
    if (result.isError || added !== true) seen.current = null;
  };
  const focusNext = useCallback(() => {
    if (next.current === null || document.getElementById(next.current.gone) !== null) return;
    // Con la confirmación aún abierta, al cerrarse.
    if (document.activeElement?.closest("dialog[open]")) return;
    const { ids } = next.current;
    next.current = null;
    if (!focusIsLost()) return;
    const target = ids.map((id) => document.getElementById(id)).find((element) => element !== null);
    (target ?? document.getElementById(REGION_ID))?.focus();
  }, []);
  const shown = tasks.map((task) => task.taskId).join();
  useEffect(() => {
    const known = seen.current;
    if (known !== null) {
      const first = shown.split(",").find((id) => !known.has(id));
      if (first === undefined) return;
      seen.current = null;
      document.getElementById(linkId(first))?.focus();
      return;
    }
    focusNext();
  }, [shown, focusNext]);

  const leaveFor = (task: TrashedTask) => {
    const at = tasks.findIndex((other) => other.taskId === task.taskId);
    next.current = {
      gone: linkId(task.taskId),
      ids: [...tasks.slice(at + 1), ...tasks.slice(0, at).reverse()].map((other) =>
        linkId(other.taskId),
      ),
    };
  };

  /** Si ya no existe para quien mira, no se dice que se eliminó: pudo perder el acceso. La lista releída lo
   * enseña. */
  async function purgeForever(task: TrashedTask): Promise<PurgeResult> {
    // Antes de enviarlo: el aviso de que cambió puede llegar antes que la respuesta.
    leaveFor(task);
    setSending(true);
    const mine = asked.current;
    try {
      await purge.mutateAsync({ taskId: task.taskId, trashedAt: task.mark });
    } catch (error) {
      const reason = reasonOf(error);
      const open = asked.current === mine;
      // Sin confirmación a la vista en la que decirlo, y sin nombrarla.
      if (reason === "gone" || (reason === "failed" && !open)) toast({ message: t("purgeGone") });
      else if (!open) toast({ message: t("purgeChangedAway") });
      if (open && reason !== "gone") setSending(false);
      if (reason === "failed") {
        if (open) next.current = null;
        return "failed";
      }
      void queryClient.invalidateQueries(trpc.trash.pathFilter());
      return reason === "gone" ? "gone" : "changed";
    }
    toast({ message: t("purged", { key: task.key }) });
    void queryClient.invalidateQueries(trpc.trash.pathFilter());
    return "purged";
  }
  const closePurge = useCallback(() => {
    setPurging(null);
    setSending(false);
    asked.current = null;
    // Si la fila sigue, a su botón; cuando se vaya, el efecto de arriba lo lleva a la siguiente.
    // Y si se fue y ha vuelto (la restauraron y la enviaron otra vez), a su enlace.
    const from = opener.current;
    if (from !== null) {
      const { button, taskId } = from;
      (button.isConnected ? button : document.getElementById(linkId(taskId)))?.focus();
    }
    focusNext();
    if (focusIsLost()) document.getElementById(REGION_ID)?.focus();
  }, [focusNext]);

  async function putBack(task: TrashedTask) {
    if (restoring.has(task.taskId)) return;
    setRestoring((current) => new Set(current).add(task.taskId));
    leaveFor(task);
    try {
      await restore.mutateAsync({ taskId: task.taskId });
      toast({ message: t("restored", { key: task.key }) });
    } catch (error) {
      // Con una razón de `core`, repetir lo mismo no sirve: la lista releída dice qué pasa.
      toast({
        message: t("restoreFailed", { key: task.key }),
        ...(reasonOf(error) === "failed"
          ? { action: { label: t("retry"), run: () => void putBack(task) } }
          : {}),
      });
    }
    await Promise.all([
      queryClient.invalidateQueries(trpc.trash.pathFilter()),
      queryClient.invalidateQueries(trpc.tasks.pathFilter()),
    ]);
    setRestoring((current) => new Set([...current].filter((id) => id !== task.taskId)));
  }

  if (denied) return <FormMessage kind="error">{t("gone")}</FormMessage>;
  return (
    <section
      id={REGION_ID}
      tabIndex={-1}
      aria-label={t("region")}
      className="flex max-w-3xl flex-col items-start gap-3 outline-offset-4"
    >
      {tasks.length === 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">{t("intro")}</p>
          <ul className="flex w-full flex-col gap-2">
            {tasks.map((task) => (
              <li
                key={task.taskId}
                className="border-border bg-card flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-surface border p-3"
              >
                <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
                  <p className="text-muted-foreground flex min-w-0 flex-wrap gap-x-2 text-xs">
                    <span className="font-mono tabular-nums" data-user-content>
                      {task.key}
                    </span>
                    {task.project === null ? null : (
                      <span className="max-w-full truncate" dir="auto" data-user-content>
                        {task.project}
                      </span>
                    )}
                  </p>
                  <Link
                    id={linkId(task.taskId)}
                    href={taskPath(task.key)}
                    prefetch={false}
                    dir="auto"
                    data-user-content
                    className="flex min-h-11 items-center font-semibold hover:underline"
                  >
                    <span className="line-clamp-3 min-w-0 wrap-anywhere [unicode-bidi:isolate]">
                      {task.title}
                    </span>
                  </Link>
                  <p className="text-muted-foreground flex flex-wrap gap-x-2 text-sm">
                    <span>
                      {t("sent", {
                        date: format.dateTime(new Date(task.trashedAt), {
                          dateStyle: "medium",
                          timeStyle: "short",
                          timeZone,
                        }),
                      })}
                    </span>
                    {task.subtasks === 0 ? null : (
                      <span>{t("withSubtasks", { count: task.subtasks })}</span>
                    )}
                  </p>
                  {task.restore === "parent_trashed" || task.restore === "project_archived" ? (
                    <p className="text-sm">
                      {t(task.restore === "parent_trashed" ? "parentTrashed" : "projectArchived")}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {task.restore === "yes" ? (
                    <Button
                      variant="secondary"
                      aria-label={t("restoreTask", { key: task.key })}
                      aria-disabled={restoring.has(task.taskId)}
                      onClick={() => void putBack(task)}
                    >
                      <RotateCcw aria-hidden="true" className="size-5" />
                      {t("restore")}
                    </Button>
                  ) : null}
                  {task.purge ? (
                    <Button
                      variant="ghost"
                      aria-label={t("purgeTask", { key: task.key })}
                      onClick={(event) => {
                        opener.current = { button: event.currentTarget, taskId: task.taskId };
                        asked.current = {};
                        setPurging(task);
                      }}
                    >
                      <Trash2 aria-hidden="true" className="size-5" />
                      {t("purge")}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {moreFailed ? <FormMessage kind="error">{t("moreFailed")}</FormMessage> : null}
      {more ? (
        <Button variant="secondary" aria-disabled={loading} onClick={() => void showMore()}>
          {t(loading ? "loading" : "showMore")}
        </Button>
      ) : null}
      {purging === null ? null : (
        <PurgeDialog
          task={purging}
          gone={gone}
          onPurge={() => purgeForever(purging)}
          onClose={closePurge}
        />
      )}
    </section>
  );
}
