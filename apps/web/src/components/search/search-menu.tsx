"use client";

// Lo que se escribe, lo que se encuentra y las acciones (FLUJO §20): el contenido de la paleta y de
// `/buscar`. Busca el servidor, con los permisos de quien mira; aquí solo se filtran las acciones.
import { SEARCH_QUERY_MAX } from "@foco/core/search-forms";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { apiError } from "../api/errors";
import { useTRPC } from "../api/trpc";
import { useFocus, useFocusProblem } from "../focus/focus-provider";
import { homePath, taskPath, trashPath } from "../shell/paths";
import { Button } from "../ui/button";
import { useToasts } from "../ui/toast";
import { matching } from "./actions";

/** Se busca al dejar de escribir. */
const PAUSE_MS = 150;

const itemClass =
  "flex min-h-12 cursor-pointer flex-col justify-center gap-0.5 rounded-control px-3 py-2 md:min-h-11 " +
  "aria-selected:bg-brand-soft aria-selected:text-on-brand-soft";
const groupClass =
  "[&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:px-3 " +
  "[&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 " +
  "[&_[cmdk-group-heading]]:text-sm [&_[cmdk-group-heading]]:font-semibold";

export interface SearchScope {
  workspaceId: string;
  /** La clave del workspace (`FOC`), para el ejemplo. */
  workspaceKey: string;
  slug: string;
  guest: boolean;
  /** Si tiene algo compartido. */
  shared: boolean;
}

/** Intro en un botón es suyo: no elige en la lista. */
export function ownEnter(event: KeyboardEvent) {
  if (event.key === "Enter") event.stopPropagation();
}

interface Option {
  value: string;
  choose: () => void;
}

export function SearchMenu({
  scope,
  go,
  onChosen,
  listClass = "",
  aside,
}: {
  scope: SearchScope;
  /** Lleva a una dirección de la app. */
  go: (href: string) => void;
  /** Ya se eligió algo, antes de hacerlo. */
  onChosen?: () => void;
  listClass?: string;
  /** Al lado de lo que se escribe. */
  aside?: ReactNode;
}) {
  const t = useTranslations("search");
  const focus = useFocus();
  const focusProblem = useFocusProblem();
  const { toast } = useToasts();
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  /** Lo último que se pidió. */
  const [asked, setAsked] = useState("");
  const [selected, setSelected] = useState("");
  /** Se pulsó Intro antes de que llegara lo de este texto: se abre lo primero cuando llegue. */
  const waiting = useRef(false);

  const wanted = text.replace(/\s+/g, " ").trim();
  useEffect(() => {
    const timer = setTimeout(() => setAsked(wanted), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [wanted]);
  const query = useQuery({
    ...useTRPC().search.find.queryOptions({ workspaceId: scope.workspaceId, text: asked }),
    enabled: asked !== "",
    staleTime: 0,
    gcTime: 0,
    // Lo anterior sigue a la vista mientras llega lo nuevo.
    placeholderData: keepPreviousData,
  });
  const answered = asked === wanted && !query.isPlaceholderData && !query.isPending;
  const settled = wanted === "" || answered;
  const failed = wanted !== "" && answered && query.isError;
  const found = wanted === "" || failed ? undefined : query.data;

  const choose = (run: () => void) => () => {
    waiting.current = false;
    onChosen?.();
    run();
  };
  const to = (href: string) => choose(() => go(href));
  /** Lo encontrado con un texto anterior se ve mientras llega lo nuevo, pero ya no se abre. */
  const current = (run: () => void) => () => {
    if (settled) run();
  };
  async function startFocus() {
    const problem = (await focus?.start({ kind: "focus" })) ?? null;
    if (problem === null) go("/foco");
    else toast({ message: focusProblem(problem) });
  }

  const tasks = (found?.tasks ?? []).map((task) => ({
    ...task,
    value: `task:${task.key}`,
    choose: to(taskPath(task.key)),
  }));
  const comments = (found?.comments ?? []).map((comment) => ({
    ...comment,
    value: `comment:${comment.commentId}`,
    choose: to(taskPath(comment.key)),
  }));
  const all: (Option & { label: string; hidden?: boolean })[] = [
    {
      value: "go:me",
      label: t("action.myTasks"),
      hidden: scope.guest,
      choose: to(homePath(scope.slug)),
    },
    {
      value: "go:shared",
      label: t("action.shared"),
      hidden: !scope.shared,
      choose: to("/compartido"),
    },
    {
      value: "focus:start",
      label: t("action.startFocus"),
      // Con una en marcha no se puede empezar otra.
      hidden: focus === null || focus.state === null || focus.state.session !== null,
      choose: choose(() => void startFocus()),
    },
    { value: "go:focus", label: t("action.focus"), choose: to("/foco") },
    { value: "go:notices", label: t("action.notifications"), choose: to("/notificaciones") },
    { value: "go:trash", label: t("action.trash"), choose: to(trashPath(scope.slug)) },
  ];
  const actions = matching(
    all.filter(({ hidden }) => hidden !== true),
    wanted,
  );
  const options: Option[] = [...tasks, ...comments, ...actions];
  const count = tasks.length + comments.length;
  const more = found !== undefined && (found.more.tasks || found.more.comments);

  // Con cada respuesta, lo elegido vuelve a ser lo primero: con una clave exacta, su tarea.
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  useEffect(() => {
    if (!settled) return;
    const [first] = latest.current;
    setSelected(first?.value ?? "");
    list.current?.scrollTo({ top: 0 });
    if (!waiting.current) return;
    waiting.current = false;
    if (!failed) first?.choose();
  }, [settled, failed, wanted, query.data]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    if (settled) return;
    // Lo que se ve es de un texto anterior: no es lo que se quiere abrir.
    event.preventDefault();
    waiting.current = true;
    setAsked(wanted);
  }

  return (
    <Command
      label={t("label")}
      shouldFilter={false}
      loop
      // Ctrl+K abre y cierra la paleta: no baja ni sube por la lista.
      vimBindings={false}
      value={selected}
      onValueChange={setSelected}
      onKeyDown={onKeyDown}
      className="flex min-h-0 flex-col gap-3"
    >
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2"
          />
          <Command.Input
            value={text}
            onValueChange={(value) => {
              waiting.current = false;
              setText(value);
            }}
            maxLength={SEARCH_QUERY_MAX}
            enterKeyHint="search"
            placeholder={t("placeholder", { key: scope.workspaceKey })}
            className="border-input bg-card text-foreground placeholder:text-muted-foreground focus-visible:border-primary min-h-12 w-full rounded-control border pr-3 pl-10"
          />
        </div>
        {aside}
      </div>
      {failed ? (
        <div className="flex flex-col items-start gap-2">
          <FormMessage kind="error">
            {t(apiError(query.error).reason === "text_invalid" ? "invalid" : "failed")}
          </FormMessage>
          {apiError(query.error).reason === "text_invalid" ? null : (
            <Button variant="secondary" onKeyDown={ownEnter} onClick={() => void query.refetch()}>
              {t("retry")}
            </Button>
          )}
        </div>
      ) : null}
      {/* Siempre en la página: así cada cambio se anuncia. */}
      <output className="text-muted-foreground text-sm">
        {wanted === "" || failed
          ? null
          : !settled
            ? t("searching")
            : count === 0
              ? t("nothing")
              : t("results", { count })}
      </output>
      <Command.List ref={list} label={t("list")} className={`overscroll-contain ${listClass}`}>
        {tasks.length === 0 ? null : (
          <Command.Group heading={t("tasks")} className={groupClass}>
            {tasks.map((task) => (
              <Command.Item
                key={task.value}
                value={task.value}
                onSelect={current(task.choose)}
                className={itemClass}
              >
                <span className="wrap-anywhere" data-user-content>
                  <span className="font-mono text-xs">{task.key}</span> <bdi>{task.title}</bdi>
                </span>
                <span className="text-sm wrap-anywhere" data-user-content>
                  <bdi>{task.columnName}</bdi>
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        )}
        {comments.length === 0 ? null : (
          <Command.Group heading={t("comments")} className={groupClass}>
            {comments.map((comment) => (
              <Command.Item
                key={comment.value}
                value={comment.value}
                onSelect={current(comment.choose)}
                className={itemClass}
              >
                <span className="line-clamp-2 wrap-anywhere" data-user-content>
                  <bdi>{comment.excerpt}</bdi>
                </span>
                <span className="text-sm wrap-anywhere">
                  {comment.authorName === null ? (
                    <span>{t(comment.automated ? "automation" : "someone")}</span>
                  ) : (
                    <bdi data-user-content>{comment.authorName}</bdi>
                  )}{" "}
                  <span>{t("in")}</span>{" "}
                  <span data-user-content>
                    <span className="font-mono text-xs">{comment.key}</span>{" "}
                    <bdi>{comment.title}</bdi>
                  </span>
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        )}
        {actions.length === 0 ? null : (
          <Command.Group heading={t("actions")} className={groupClass}>
            {actions.map((action) => (
              <Command.Item
                key={action.value}
                value={action.value}
                onSelect={action.choose}
                className={itemClass}
              >
                {action.label}
              </Command.Item>
            ))}
          </Command.Group>
        )}
      </Command.List>
      {more ? <p className="text-muted-foreground text-sm">{t("more")}</p> : null}
    </Command>
  );
}
