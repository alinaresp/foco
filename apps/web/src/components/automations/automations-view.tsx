"use client";

// Automatizaciones de un workspace (FLUJO §22): las reglas de cada proyecto, lo que dice cada una, si está
// activa y lo que ha hecho; y el constructor. Solo para quien las gestiona; `core` lo vuelve a comprobar.
import type { Automation, AutomationOptions } from "@foco/core";
import { wsChannel } from "@foco/core/realtime-protocol";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useHydrated } from "../account/use-hydrated";
import { useTRPC } from "../api/trpc";
import { useChannels } from "../realtime/realtime-provider";
import { refreshQueries } from "../realtime/refresh-queries";
import { UnsavedNotice, UnsavedProvider, useLeave } from "../task/unsaved";
import { reasonOf } from "../task/use-task";
import { Button } from "../ui/button";
import { useFocusReturn } from "../ui/use-focus-return";
import { Builder, type Project, type SaveRule } from "./builder";
import { useAutomationProblem } from "./problem";
import { RuleSummary } from "./rule-summary";
import { RunsList } from "./runs-list";

/** Lo que cambia una regla o lo que nombra. */
const CHANGES = /^(automation|board|column|field|tag|member|project|grant)\./;
/** Lo que solo cambia las ejecuciones, que llevan el título de hoy de su tarea. */
const CHANGES_RUNS = /^(automation\.ran|task\.(updated|purged))$/;
const NEW_ID = "nueva-automatizacion";
const editId = (automationId: string) => `editar-${automationId}`;
const deleteId = (automationId: string) => `borrar-${automationId}`;

export function AutomationsView(props: { workspaceId: string; projects: readonly Project[] }) {
  return (
    <UnsavedProvider>
      <View {...props} />
    </UnsavedProvider>
  );
}

function View({ workspaceId, projects }: { workspaceId: string; projects: readonly Project[] }) {
  const t = useTranslations("automations");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const hydrated = useHydrated();
  const query = useQuery({
    ...trpc.automations.list.queryOptions({ workspaceId }),
    refetchOnMount: "always",
  });
  const create = useMutation(trpc.automations.create.mutationOptions());
  const update = useMutation(trpc.automations.update.mutationOptions());
  const filter = trpc.automations.pathFilter();
  const refresh = useMemo(
    () => refreshQueries(queryClient, trpc.automations.pathFilter()),
    [queryClient, trpc],
  );
  const refreshRuns = useMemo(
    () => refreshQueries(queryClient, trpc.automations.runs.pathFilter()),
    [queryClient, trpc],
  );
  useChannels([wsChannel(workspaceId)], {
    event: ({ type }) => {
      if (CHANGES_RUNS.test(type)) refreshRuns();
      else if (CHANGES.test(type)) refresh();
    },
    resync: refresh,
    lost: refresh,
  });
  /** `null`, la lista; si no, la regla que se escribe, nueva sin `automation`. */
  const [writing, setWriting] = useState<{ automation: Automation | null } | null>(null);
  const leave = useLeave();
  const focus = useFocusReturn(query.data);
  const close = (backTo: string) => {
    focus.done(backTo, NEW_ID);
    setWriting(null);
  };
  const { data } = query;
  const denied = query.isError && reasonOf(query.error) === "gone";

  const save: SaveRule = async ({ projectId, name, rule }) => {
    const automation = writing?.automation ?? null;
    let automationId: string;
    try {
      if (automation === null) {
        ({ automationId } = await create.mutateAsync({ projectId, name, rule }));
      } else {
        ({ automationId } = automation);
        await update.mutateAsync({ automationId, name, rule });
      }
    } catch (error) {
      return reasonOf(error);
    }
    await queryClient.invalidateQueries(filter);
    close(editId(automationId));
    return null;
  };

  if (writing !== null) {
    const { automation } = writing;
    return (
      <>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <UnsavedNotice text={t("unsaved")} />
        <Builder
          automation={automation}
          projects={projects}
          save={save}
          onClose={() =>
            leave(() => close(automation === null ? NEW_ID : editId(automation.automationId)))
          }
        />
      </>
    );
  }
  const rules = denied ? undefined : data?.automations;
  const byProject = new Map<string, Automation[]>();
  for (const one of rules ?? []) {
    byProject.set(one.projectId, [...(byProject.get(one.projectId) ?? []), one]);
  }
  return (
    <>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground max-w-3xl">{t("intro")}</p>
      {projects.length === 0 ? (
        <p>{t("noProjects")}</p>
      ) : (
        <Button
          id={NEW_ID}
          className="self-start"
          disabled={!hydrated}
          onClick={() => setWriting({ automation: null })}
        >
          <Plus aria-hidden="true" className="size-4" />
          {t("new")}
        </Button>
      )}
      {rules === undefined ? (
        query.isError ? (
          <div className="flex flex-col items-start gap-2">
            <FormMessage kind="error">{t("loadFailed")}</FormMessage>
            <Button variant="secondary" onClick={() => void query.refetch()}>
              {t("retry")}
            </Button>
          </div>
        ) : (
          <output className="text-muted-foreground">{t("loading")}</output>
        )
      ) : rules.length === 0 && projects.length > 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
      ) : (
        [...byProject].map(([projectId, own]) => (
          <ProjectRules
            key={projectId}
            projectId={projectId}
            name={own[0]!.projectName}
            rules={own}
            onEdit={(automation) => setWriting({ automation })}
          />
        ))
      )}
    </>
  );
}

function ProjectRules({
  projectId,
  name,
  rules,
  onEdit,
}: {
  projectId: string;
  name: string;
  rules: readonly Automation[];
  onEdit: (automation: Automation) => void;
}) {
  const trpc = useTRPC();
  const id = useId();
  const { data } = useQuery(trpc.automations.options.queryOptions({ projectId }));
  return (
    <section aria-labelledby={id} className="flex max-w-3xl flex-col gap-2">
      <h2 id={id} className="text-lg font-semibold wrap-anywhere" dir="auto" data-user-content>
        {name}
      </h2>
      <ul className="flex flex-col gap-3">
        {rules.map((one) => (
          <Rule key={one.automationId} one={one} options={data} onEdit={() => onEdit(one)} />
        ))}
      </ul>
    </section>
  );
}

function Rule({
  one,
  options,
  onEdit,
}: {
  one: Automation;
  options: AutomationOptions | undefined;
  onEdit: () => void;
}) {
  const t = useTranslations("automations");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const problemText = useAutomationProblem();
  const hydrated = useHydrated();
  const id = useId();
  const { automationId, name, enabled, paused } = one;
  const update = useMutation(trpc.automations.update.mutationOptions());
  const remove = useMutation(trpc.automations.delete.mutationOptions());
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  // El foco va a lo que no quita nada, y al volver, al botón que lo abrió.
  const asked = useRef(false);
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (asked.current) document.getElementById(deleteId(automationId))?.focus();
    asked.current = asking;
  }, [asking, automationId]);

  async function send(change: () => Promise<unknown>, after: () => void) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await change();
      after();
    } catch (failure) {
      setError(problemText(reasonOf(failure)));
    }
    await queryClient.invalidateQueries(trpc.automations.list.pathFilter());
    setBusy(false);
  }

  return (
    <li className="border-border bg-card flex flex-col gap-3 rounded-surface border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-semibold wrap-anywhere" dir="auto" data-user-content>
          {name}
        </h3>
        <p className={`text-sm ${enabled ? "text-success-text" : "text-muted-foreground"}`}>
          {t(enabled ? "on" : paused ? "paused" : "off")}
        </p>
      </div>
      {one.rule === null ? (
        <FormMessage kind="error">{t("unreadable")}</FormMessage>
      ) : options === undefined ? null : (
        <RuleSummary rule={one.rule} options={options} />
      )}
      <p className="text-muted-foreground text-sm">
        {one.creatorName === null ? (
          t("nobody")
        ) : (
          <>
            <span>{t("actsAs")}</span> <bdi data-user-content>{one.creatorName}</bdi>
          </>
        )}
      </p>
      <div aria-live="polite">
        {error === null ? null : <FormMessage kind="error">{error}</FormMessage>}
      </div>
      {asking ? (
        <div className="flex flex-col gap-2">
          <p id={`${id}-pregunta`} className="text-sm wrap-anywhere">
            {t("confirmDelete", { name })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              aria-disabled={busy}
              onClick={() =>
                void send(
                  () => remove.mutateAsync({ automationId }),
                  // Su fila se va: el foco, a lo primero de la página.
                  () => document.getElementById(NEW_ID)?.focus(),
                )
              }
            >
              {t("deleteYes")}
            </Button>
            <Button
              ref={keep}
              variant="secondary"
              aria-describedby={`${id}-pregunta`}
              onClick={() => setAsking(false)}
            >
              {t("keep")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            id={editId(automationId)}
            variant="secondary"
            disabled={!hydrated}
            aria-label={t("editOne", { name })}
            onClick={onEdit}
          >
            {t("edit")}
          </Button>
          <Button
            variant="secondary"
            disabled={!hydrated}
            aria-disabled={busy}
            aria-label={t(enabled ? "turnOffOne" : "turnOnOne", { name })}
            onClick={() =>
              void send(
                () => update.mutateAsync({ automationId, enabled: !enabled }),
                () => {},
              )
            }
          >
            {t(enabled ? "turnOff" : "turnOn")}
          </Button>
          <Button
            id={deleteId(automationId)}
            variant="ghost"
            disabled={!hydrated}
            aria-label={t("deleteOne", { name })}
            onClick={() => setAsking(true)}
          >
            {t("delete")}
          </Button>
        </div>
      )}
      <button
        type="button"
        disabled={!hydrated}
        aria-expanded={open}
        aria-controls={`${id}-ejecuciones`}
        aria-label={t("runsOf", { name })}
        onClick={() => setOpen(!open)}
        className="text-link hover:bg-muted -ml-2 inline-flex min-h-11 items-center gap-1 self-start rounded-control px-2 text-sm font-semibold"
      >
        {t("showRuns")}
        <ChevronDown
          aria-hidden="true"
          className={`size-4 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div id={`${id}-ejecuciones`} hidden={!open} className="flex flex-col gap-2">
        {open ? <RunsList automationId={automationId} name={name} /> : null}
      </div>
    </li>
  );
}
