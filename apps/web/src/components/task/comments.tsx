"use client";

// Los comentarios de la tarea (PRD §7.2, FLUJO §18): hilos de un nivel, de los más antiguos a los más
// recientes, con los anteriores tras «Ver anteriores». Se releen con cada aviso del tiempo real, como
// la tarea. Qué se puede hacer con cada uno lo dice la API.
import type { CommentThread, TaskComment, TaskDetail } from "@foco/core";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { holdRefresh } from "../realtime/refresh";
import { Avatar } from "../settings/avatar";
import { Button } from "../ui/button";
import { AttachmentList } from "./attachments";
import { CommentForm, type Keep } from "./comment-form";
import { Markdown } from "./markdown";
import { useMarkdownLabels } from "./markdown-labels";
import { useProblemText } from "./problems";
import { SectionHeading } from "./section-heading";
import { reasonOf } from "./use-task";

const MINUTE = 60_000;
const WEEK = 7 * 24 * 60 * MINUTE;
const textButton =
  "text-link hover:bg-muted inline-flex min-h-11 min-w-11 items-center justify-center rounded-control px-2 text-sm font-semibold";

/** Hace cuánto, o la fecha si ya pasó una semana. */
function When({ at, timeZone }: { at: string; timeZone: string }) {
  const t = useTranslations("task.comments");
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

/** Lo que queda de uno que han borrado. */
const gone = <T extends TaskComment>(comment: T): T =>
  comment.deleted
    ? comment
    : {
        ...comment,
        author: null,
        bodyMd: "",
        deleted: true,
        mentions: [],
        attachments: [],
        allowed: { edit: false, delete: false },
      };

/** El mismo objeto si ya estaba así: el que se retiene cambia con el que se enseña. */
const goneThread = (thread: CommentThread): CommentThread =>
  thread.deleted && thread.replies.length === 0 ? thread : { ...gone(thread), replies: [] };

/** Lo que hace falta de la sección en cada comentario. */
interface Shared {
  taskId: string;
  timeZone: string;
  /** `null` si se guardó; si no, la razón. */
  save: (send: () => Promise<unknown>) => Promise<string | null>;
  /** Tras borrar uno: sus botones ya no están. */
  focusSection: () => void;
  /** Retiene un hilo mientras un formulario suyo está abierto. */
  hold: (formId: string, thread: CommentThread | null) => void;
}

function Comment({
  comment,
  replies = 0,
  keep,
  shared: { taskId, timeZone, save, focusSection },
}: {
  comment: TaskComment;
  replies?: number;
  keep: Keep;
  shared: Shared;
}) {
  const t = useTranslations("task.comments");
  const tTask = useTranslations("task");
  const problemText = useProblemText();
  const labels = useMarkdownLabels();
  const trpc = useTRPC();
  const update = useMutation(trpc.comments.update.mutationOptions());
  const remove = useMutation(trpc.comments.delete.mutationOptions());
  const [mode, setMode] = useState<"read" | "edit" | "delete">("read");
  const [error, setError] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const was = useRef(mode);
  useEffect(() => {
    if (mode === "delete") confirmButton.current?.focus();
    if (mode === "read" && was.current === "edit") editButton.current?.focus();
    if (mode === "read" && was.current === "delete") deleteButton.current?.focus();
    was.current = mode;
  }, [mode]);

  const editing = mode === "edit";
  if (comment.deleted && !editing) {
    return <p className="text-muted-foreground text-sm">{t("deleted")}</p>;
  }
  const { commentId, author, allowed } = comment;
  const name = author?.name ?? t("someone");

  async function confirmed() {
    if (remove.isPending) return;
    setError(null);
    const reason = await save(() => remove.mutateAsync({ taskId, commentId }));
    if (reason === null) focusSection();
    else setError(problemText(reason));
  }

  return (
    <div className="flex gap-3">
      <Avatar name={author?.name ?? "?"} image={author?.image ?? null} size="small" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          {author === null ? (
            <span className="font-semibold">{name}</span>
          ) : (
            <span className="font-semibold wrap-anywhere" dir="auto" data-user-content>
              {name}
            </span>
          )}
          <When at={comment.createdAt} timeZone={timeZone} />
          {comment.edited ? (
            <span className="text-muted-foreground text-sm">{t("edited")}</span>
          ) : null}
        </p>
        {comment.deleted ? (
          // Lo borraron mientras se editaba: lo escrito sigue ahí para copiarlo.
          <p className="text-muted-foreground text-sm">{t("deleted")}</p>
        ) : null}
        {editing ? (
          <CommentForm
            taskId={taskId}
            label={t("edit")}
            submitLabel={tTask("save")}
            initial={comment.bodyMd}
            onSave={(bodyMd, { from }) =>
              save(() =>
                update.mutateAsync({ taskId, commentId, bodyMd, expected: { bodyMd: from } }),
              )
            }
            onClose={() => setMode("read")}
            keep={keep}
          />
        ) : (
          <Markdown source={comment.bodyMd} labels={labels} mentions={comment.mentions} />
        )}
        <AttachmentList attachments={comment.attachments} />
        {mode === "delete" ? (
          <div className="border-border flex flex-col gap-2 rounded-surface border p-3">
            <p className="text-sm">{t(replies > 0 ? "deleteWithReplies" : "deleteIntro")}</p>
            {error === null ? null : <FormMessage kind="error">{error}</FormMessage>}
            <div className="flex flex-wrap gap-2">
              <Button
                ref={confirmButton}
                variant="destructive"
                aria-disabled={remove.isPending}
                onClick={() => void confirmed()}
              >
                {tTask("delete")}
              </Button>
              <Button variant="ghost" onClick={() => setMode("read")}>
                {tTask("cancel")}
              </Button>
            </div>
          </div>
        ) : null}
        {mode === "read" && (allowed.edit || allowed.delete) ? (
          <div className="-ml-2 flex flex-wrap">
            {allowed.edit ? (
              <button
                ref={editButton}
                type="button"
                aria-label={t("editOwn")}
                className={textButton}
                onClick={() => setMode("edit")}
              >
                {tTask("edit")}
              </button>
            ) : null}
            {allowed.delete ? (
              <button
                ref={deleteButton}
                type="button"
                aria-label={t("deleteOf", { name })}
                className={textButton}
                onClick={() => {
                  setError(null);
                  setMode("delete");
                }}
              >
                {tTask("delete")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Una respuesta. Mientras se edita, sigue ahí aunque la borren. */
function Reply({
  reply,
  keep,
  holdReply,
  shared,
}: {
  reply: TaskComment;
  keep: Keep;
  holdReply: (reply: TaskComment, held: boolean) => void;
  shared: Shared;
}) {
  const keepReply = useCallback<Keep>(
    (formId) => {
      const release = keep(formId);
      holdReply(reply, true);
      return () => {
        holdReply(reply, false);
        release();
      };
    },
    [holdReply, keep, reply],
  );
  return <Comment comment={reply} keep={keepReply} shared={shared} />;
}

function Thread({
  thread,
  canComment,
  shared,
}: {
  thread: CommentThread;
  canComment: boolean;
  shared: Shared;
}) {
  const t = useTranslations("task.comments");
  const trpc = useTRPC();
  const create = useMutation(trpc.comments.create.mutationOptions());
  const [replying, setReplying] = useState(false);
  const replyButton = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !replying) replyButton.current?.focus();
    was.current = replying;
  }, [replying]);
  const { taskId, save, hold } = shared;
  const keep = useCallback<Keep>(
    (formId) => {
      hold(formId, thread);
      return () => hold(formId, null);
    },
    [hold, thread],
  );
  const { commentId, replies } = thread;
  const [editing, setEditing] = useState<ReadonlyMap<string, TaskComment>>(new Map());
  const holdReply = useCallback((reply: TaskComment, isHeld: boolean) => {
    setEditing((current) => {
      const next = new Map(current);
      if (isHeld) next.set(reply.commentId, reply);
      else next.delete(reply.commentId);
      return next;
    });
  }, []);
  const there = new Set(replies.map((reply) => reply.commentId));
  const shownReplies = [
    ...replies,
    ...[...editing.values()].filter((reply) => !there.has(reply.commentId)).map(gone),
    // Los ids van en orden de creación.
  ].toSorted((a, b) => (a.commentId < b.commentId ? -1 : 1));
  const name = thread.author?.name ?? t("someone");
  return (
    <li className="flex flex-col gap-2">
      <Comment comment={thread} replies={replies.length} keep={keep} shared={shared} />
      <div className="border-border ml-3 flex flex-col gap-2 border-l pl-4 empty:hidden">
        {shownReplies.length === 0 ? null : (
          <ul className="flex flex-col gap-3" aria-label={t("replies", { name })}>
            {shownReplies.map((reply) => (
              <li key={reply.commentId}>
                <Reply reply={reply} keep={keep} holdReply={holdReply} shared={shared} />
              </li>
            ))}
          </ul>
        )}
        {!canComment ? null : replying ? (
          <CommentForm
            taskId={taskId}
            label={t("reply")}
            submitLabel={t("replySubmit")}
            canAttach
            onSave={(bodyMd, { attachmentIds }) =>
              save(() => create.mutateAsync({ taskId, bodyMd, attachmentIds, replyTo: commentId }))
            }
            onClose={() => setReplying(false)}
            keep={keep}
          />
        ) : (
          <button
            ref={replyButton}
            type="button"
            aria-label={t("replyTo", { name })}
            className={`${textButton} -ml-2 self-start`}
            onClick={() => setReplying(true)}
          >
            {t("replySubmit")}
          </button>
        )}
      </div>
    </li>
  );
}

export function Comments({ task }: { task: TaskDetail }) {
  const t = useTranslations("task.comments");
  const tTask = useTranslations("task");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { taskId } = task;
  const canComment = task.allowed.comment;
  const query = useInfiniteQuery(
    trpc.comments.list.infiniteQueryOptions(
      { taskId },
      { getNextPageParam: (page) => page.before, refetchOnMount: "always" },
    ),
  );
  const create = useMutation(trpc.comments.create.mutationOptions());
  const section = useRef<HTMLElement>(null);
  const { data, isError } = query;

  const save: Shared["save"] = async (send) => {
    const release = holdRefresh();
    try {
      await send();
      // A la vista antes de cerrar el formulario. Si no se puede releer, ya se guardó.
      await queryClient.invalidateQueries(trpc.comments.pathFilter());
      return null;
    } catch (caught) {
      const reason = reasonOf(caught);
      // Para que se vea con qué choca.
      if (reason === "comment_changed") {
        try {
          await queryClient.invalidateQueries(trpc.comments.pathFilter(), { throwOnError: true });
        } catch {
          // Sin haberlo visto no se puede sustituir: la próxima vez vuelve a chocar.
          return "failed";
        }
      }
      return reason;
    } finally {
      release();
    }
  };

  // Un comentario nuevo empuja el hilo más antiguo a una página sin cargar: si se está escribiendo en
  // él, se queda, y se carga esa página.
  const [held, setHeld] = useState<ReadonlyMap<string, CommentThread>>(new Map());
  const hold = useCallback<Shared["hold"]>((formId, thread) => {
    setHeld((current) => {
      const next = new Map(current);
      if (thread === null) next.delete(formId);
      else next.set(formId, thread);
      return next;
    });
  }, []);

  const [paging, setPaging] = useState(false);
  async function showPrevious() {
    if (paging) return;
    setPaging(true);
    // Pedir otra página cancelaría la relectura en curso, y un aviso, la página: una detrás de otra.
    const release = holdRefresh();
    try {
      if (query.isFetching) await query.refetch({ cancelRefetch: false });
      await query.fetchNextPage();
    } finally {
      release();
      setPaging(false);
    }
  }

  // Las páginas van de la última a la primera. Al releer, un hilo puede llegar en dos.
  const loaded = new Map(
    (data?.pages ?? [])
      .toReversed()
      .flatMap((page) => page.threads)
      .map((thread) => [thread.commentId, thread]),
  );
  const [oldest] = loaded.values();
  const kept = new Map(
    [...held.values()]
      .filter(({ commentId }) => !loaded.has(commentId))
      .map((thread) => {
        // Los ids van en orden de creación. Si no es más antiguo que lo cargado, no está en otra
        // página: se ha borrado. Queda solo lo que se estaba escribiendo.
        const paged =
          query.hasNextPage && oldest !== undefined && thread.commentId < oldest.commentId;
        return [thread.commentId, paged ? thread : goneThread(thread)];
      }),
  );
  // El hilo en el que se escribe quedó en una página sin cargar: se carga, para que siga en vivo.
  const behind =
    query.hasNextPage &&
    oldest !== undefined &&
    [...kept.keys()].some((commentId) => commentId < oldest.commentId);
  useEffect(() => {
    if (behind && !paging && !query.isFetchNextPageError) void showPrevious();
  });
  const threads = [...kept.values(), ...loaded.values()];
  const [latest] = data?.pages ?? [];
  const total = latest?.total ?? 0;
  const shared: Shared = {
    taskId,
    timeZone: latest?.timeZone ?? "UTC",
    save,
    hold,
    focusSection: () => section.current?.focus(),
  };

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={t("title")}
      className="flex flex-col gap-4 outline-offset-4"
    >
      <SectionHeading className="flex items-baseline gap-2">
        {t("title")}
        {total === 0 ? null : (
          <span className="text-muted-foreground text-sm font-normal tabular-nums">
            {t("count", { count: total })}
          </span>
        )}
      </SectionHeading>
      {data === undefined ? (
        isError ? null : (
          <p className="text-muted-foreground text-sm">{t("loading")}</p>
        )
      ) : threads.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("empty")}</p>
      ) : (
        <>
          {query.hasNextPage ? (
            <Button
              variant="secondary"
              className="self-start"
              aria-disabled={paging}
              onClick={() => void showPrevious()}
            >
              {t(paging ? "loading" : "previous")}
            </Button>
          ) : null}
          <ul className="flex flex-col gap-5">
            {threads.map((thread) => (
              <Thread
                key={thread.commentId}
                thread={thread}
                canComment={canComment}
                shared={shared}
              />
            ))}
          </ul>
        </>
      )}
      {isError ? (
        <div className="flex flex-col items-start gap-2">
          <FormMessage kind="error">{t("loadFailed")}</FormMessage>
          <Button variant="secondary" onClick={() => void query.refetch()}>
            {t("retry")}
          </Button>
        </div>
      ) : null}
      {canComment ? (
        <CommentForm
          taskId={taskId}
          label={t("write")}
          submitLabel={t("submit")}
          canAttach
          onSave={(bodyMd, { attachmentIds }) =>
            save(() => create.mutateAsync({ taskId, bodyMd, attachmentIds }))
          }
        />
      ) : task.trashed || task.archived ? null : (
        <p className="text-muted-foreground text-sm">{tTask("comments.readOnly")}</p>
      )}
    </section>
  );
}
