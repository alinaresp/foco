"use client";

// Dependencias de una tarea (FLUJO §23): cuáles la bloquean, a cuáles bloquea, con cuáles está
// relacionada y los duplicados. Se añaden buscando la otra por su clave o su título, en el mismo
// workspace. Solo salen las que quien mira puede leer; las reglas (ciclos, permisos) son de `core`.
import type { DependencyKind, DependencyView, TaskDetail } from "@foco/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleCheck, Lock, X } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useHydrated } from "../account/use-hydrated";
import { apiError } from "../api/errors";
import { useTRPC } from "../api/trpc";
import { taskPath } from "../shell/paths";
import { smallIconButton } from "../task/line-form";
import { useProblemText } from "../task/problems";
import { SectionHeading } from "../task/section-heading";
import type { Save } from "../task/use-task";
import { Button } from "../ui/button";
import { TextField } from "../ui/text-field";
import { useFocusReturn } from "../ui/use-focus-return";

const KINDS = ["blocked_by", "blocks", "relates_to", "duplicates"] as const;
const SHOWN = [...KINDS, "duplicated_by"] as const satisfies readonly DependencyView[];
/** Se busca al dejar de escribir. */
const PAUSE_MS = 200;

export function TaskDependencies({
  task,
  settled,
  save,
  inPanel,
}: {
  task: TaskDetail;
  /** Ya hecha o cerrada: nada la bloquea. */
  settled: boolean;
  save: Save;
  inPanel: boolean;
}) {
  const t = useTranslations("dependencies");
  const trpc = useTRPC();
  const problemText = useProblemText();
  const remove = useMutation(trpc.dependencies.remove.mutationOptions());
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const focus = useFocusReturn(task.dependencies);
  const { write } = task.allowed;
  if (task.dependencies.length === 0 && !write) return null;
  const triggerId = `${id}-anadir`;

  function close() {
    setAdding(false);
    focus.cancelled(triggerId);
  }

  return (
    <section aria-label={t("title")} className="flex flex-col gap-2">
      <SectionHeading>{t("title")}</SectionHeading>
      {SHOWN.map((relation) => {
        const list = task.dependencies.filter((other) => other.relation === relation);
        if (list.length === 0) return null;
        return (
          <div key={relation} className="flex flex-col">
            <SectionHeading nested className="text-sm">
              {t(`kinds.${relation}`)}
            </SectionHeading>
            <ul aria-label={t(`kinds.${relation}`)} className="flex flex-col">
              {list.map((other) => (
                <li key={other.taskId} className="flex min-w-0 items-center gap-2 text-sm">
                  {relation === "blocked_by" && !other.done && !settled ? (
                    <Lock aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
                  ) : null}
                  <Link
                    href={taskPath(other.key)}
                    prefetch={false}
                    replace={inPanel}
                    scroll={!inPanel}
                    className="text-link flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 underline"
                  >
                    <span className="font-mono text-xs tabular-nums" data-user-content>
                      {other.key}
                    </span>
                    <span
                      dir="auto"
                      className="wrap-anywhere [unicode-bidi:isolate]"
                      data-user-content
                    >
                      {other.title}
                    </span>
                  </Link>
                  {other.done ? (
                    <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-xs">
                      <CircleCheck aria-hidden="true" className="text-success-text size-4" />
                      {t("done")}
                    </span>
                  ) : null}
                  {write ? (
                    <button
                      type="button"
                      className={smallIconButton}
                      aria-label={t("remove", { key: other.key })}
                      onClick={() => {
                        setError(null);
                        focus.done(triggerId);
                        void save(() =>
                          remove.mutateAsync({ taskId: task.taskId, otherTaskId: other.taskId }),
                        ).then((reason) => {
                          // Si ya no estaba, es lo que se quería.
                          if (reason !== null && reason !== "gone") setError(problemText(reason));
                        });
                      }}
                    >
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <div aria-live="polite">
        {error === null ? null : <FormMessage kind="error">{error}</FormMessage>}
      </div>
      {!write ? null : adding ? (
        <AddDependency task={task} save={save} onClose={close} />
      ) : (
        <Button
          id={triggerId}
          variant="ghost"
          className="-ml-2 self-start"
          onClick={() => {
            setError(null);
            setAdding(true);
          }}
        >
          {t("add")}
        </Button>
      )}
    </section>
  );
}

function AddDependency({
  task,
  save,
  onClose,
}: {
  task: TaskDetail;
  save: Save;
  onClose: () => void;
}) {
  const t = useTranslations("dependencies");
  const trpc = useTRPC();
  const problemText = useProblemText();
  const hydrated = useHydrated();
  const id = useId();
  const add = useMutation(trpc.dependencies.add.mutationOptions());
  const [relation, setRelation] = useState<DependencyKind>("blocked_by");
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = `${id}-buscar`;

  useEffect(() => document.getElementById(inputId)?.focus(), [inputId]);
  const wanted = text.replace(/\s+/g, " ").trim();
  useEffect(() => {
    const timer = setTimeout(() => setAsked(wanted), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [wanted]);
  const query = useQuery({
    ...trpc.search.find.queryOptions({
      workspaceId: task.workspace.workspaceId,
      text: asked,
      linkableTo: task.taskId,
    }),
    enabled: asked !== "",
    staleTime: 0,
    gcTime: 0,
  });
  const settled = wanted !== "" && asked === wanted && !query.isPending;
  const known = new Set([task.taskId, ...task.dependencies.map((other) => other.taskId)]);
  const found = settled
    ? (query.data?.tasks ?? []).filter((other) => !known.has(other.taskId))
    : undefined;

  async function choose(otherTaskId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    let forbidden = false;
    const reason = await save(async () => {
      try {
        await add.mutateAsync({ taskId: task.taskId, otherTaskId, relation });
      } catch (caught) {
        forbidden = apiError(caught).code === "FORBIDDEN";
        throw caught;
      }
    });
    setBusy(false);
    if (reason === null) onClose();
    else setError(forbidden ? t("forbidden") : problemText(reason));
  }

  return (
    <fieldset
      aria-label={t("add")}
      className="border-border flex min-w-0 flex-col gap-3 rounded-surface border p-3"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-relacion`} className="text-sm font-semibold">
          {t("kindLabel")}
        </label>
        <select
          id={`${id}-relacion`}
          disabled={!hydrated}
          className="border-input bg-card min-h-12 w-full rounded-control border px-3"
          value={relation}
          onChange={(event) => {
            const next = KINDS.find((kind) => kind === event.target.value);
            if (next !== undefined) setRelation(next);
          }}
        >
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`kinds.${kind}`)}
            </option>
          ))}
        </select>
      </div>
      <TextField
        id={inputId}
        type="search"
        label={t("search")}
        hint={t("searchHint")}
        autoComplete="off"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setError(null);
        }}
      />
      <output className="text-muted-foreground text-sm">
        {wanted === ""
          ? null
          : !settled
            ? t("searching")
            : query.isError
              ? t("searchFailed")
              : found === undefined || found.length === 0
                ? t("none")
                : t("found", { count: found.length })}
      </output>
      {found === undefined || found.length === 0 ? null : (
        <ul aria-label={t("results")} className="flex max-h-72 flex-col overflow-y-auto">
          {found.map((other) => (
            <li key={other.taskId}>
              <button
                type="button"
                aria-disabled={busy}
                onClick={() => void choose(other.taskId)}
                className="hover:bg-muted flex min-h-11 w-full min-w-0 flex-wrap items-center gap-x-2 rounded-control px-2 text-left text-sm"
              >
                <span className="font-mono text-xs tabular-nums" data-user-content>
                  {other.key}
                </span>
                <span
                  dir="auto"
                  className="min-w-0 wrap-anywhere [unicode-bidi:isolate]"
                  data-user-content
                >
                  {other.title}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error === null ? null : <FormMessage kind="error">{error}</FormMessage>}
      <Button
        variant="ghost"
        className="self-start"
        aria-disabled={busy}
        onClick={() => {
          // Guardando no se cierra: al acabar se llevaría otro formulario abierto después.
          if (!busy) onClose();
        }}
      >
        {t("cancel")}
      </Button>
    </fieldset>
  );
}
