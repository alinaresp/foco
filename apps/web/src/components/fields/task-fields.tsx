"use client";

// Campos personalizados de una tarea (FLUJO §23): los de su proyecto, que rellena quien puede editarla,
// y los que conserva de otros proyectos, tras un botón y solo para leer (PRD DP-24). Texto, número y
// fecha se guardan con su botón; casilla y lista, al elegir.
import type { FieldValue, PreviousField, TaskDetail, TaskField } from "@foco/core";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useId, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useHydrated } from "../account/use-hydrated";
import { useTRPC } from "../api/trpc";
import { useProblemText } from "../task/problems";
import { SectionHeading } from "../task/section-heading";
import { useFormEscape, useUnsaved } from "../task/unsaved";
import type { Save } from "../task/use-task";
import { Button } from "../ui/button";
import { TextField } from "../ui/text-field";
import { FieldText } from "./field-value";
import { parseNumber, typedNumber } from "./format";

type SaveValue = (value: FieldValue | null) => Promise<string | null>;

export function TaskFields({ task, save }: { task: TaskDetail; save: Save }) {
  const t = useTranslations("fields");
  const trpc = useTRPC();
  const set = useMutation(trpc.fields.set.mutationOptions());
  const { write } = task.allowed;
  const shown = write ? task.fields : task.fields.filter((field) => field.value !== null);
  if (shown.length === 0 && task.previousFields.length === 0) return null;

  const saveOf =
    (fieldId: string): SaveValue =>
    async (value) => {
      const reason = await save(() => set.mutateAsync({ taskId: task.taskId, fieldId, value }));
      // Lo que ya no existe es casi siempre el campo, no la tarea que se está viendo.
      return reason === "gone" ? "field_gone" : reason;
    };

  return (
    <section aria-label={t("title")} className="flex flex-col gap-2">
      <SectionHeading>{t("title")}</SectionHeading>
      {shown.length === 0 ? null : write ? (
        <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {shown.map((field) =>
            field.type === "checkbox" || field.type === "select" ? (
              <Choice key={field.fieldId} field={field} onSave={saveOf(field.fieldId)} />
            ) : (
              <Line key={field.fieldId} field={field} onSave={saveOf(field.fieldId)} />
            ),
          )}
        </div>
      ) : (
        <Values fields={shown} />
      )}
      {task.previousFields.length === 0 ? null : <Previous fields={task.previousFields} />}
    </section>
  );
}

function Name({ children }: { children: string }) {
  return (
    <span dir="auto" className="wrap-anywhere" data-user-content>
      {children}
    </span>
  );
}

function Values({ fields }: { fields: readonly TaskField[] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2 text-sm">
      {fields.map((field) =>
        field.value === null ? null : (
          <div key={field.fieldId} className="contents">
            <dt className="font-semibold">
              <Name>{field.name}</Name>
            </dt>
            <dd>
              <FieldText field={field} value={field.value} />
            </dd>
          </div>
        ),
      )}
    </dl>
  );
}

/** Los de otros proyectos, cada uno bajo el suyo. */
function Previous({ fields }: { fields: readonly PreviousField[] }) {
  const t = useTranslations("fields");
  const id = useId();
  const [open, setOpen] = useState(false);
  const projects = new Map<string, PreviousField[]>();
  for (const field of fields) {
    projects.set(field.projectSlug, [...(projects.get(field.projectSlug) ?? []), field]);
  }
  // Dos proyectos pueden llamarse igual: entonces se añade lo que los distingue en su dirección.
  const names = [...projects.values()].map(([first]) => first!.projectName);
  const repeated = (name: string) => names.indexOf(name) !== names.lastIndexOf(name);
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="text-link hover:bg-muted -ml-2 inline-flex min-h-11 items-center gap-1 self-start rounded-control px-2 text-sm font-semibold"
      >
        {t("showPrevious", { count: fields.length })}
        <ChevronDown
          aria-hidden="true"
          className={`size-4 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div id={id} hidden={!open} className="flex flex-col gap-3">
        <p className="text-muted-foreground text-sm">{t("previousHint")}</p>
        {[...projects].map(([projectSlug, kept]) => {
          const { projectName } = kept[0]!;
          return (
            <div key={projectSlug} className="flex flex-col gap-1">
              <SectionHeading nested className="text-sm">
                <Name>
                  {repeated(projectName) ? `${projectName} (${projectSlug})` : projectName}
                </Name>
              </SectionHeading>
              <Values fields={kept} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Casilla o lista: se guarda al elegir. Mientras viaja se ve lo elegido; si se elige otra cosa entretanto,
 * se guarda después. */
function Choice({ field, onSave }: { field: TaskField; onSave: SaveValue }) {
  const t = useTranslations("fields");
  const problemText = useProblemText();
  const hydrated = useHydrated();
  const id = useId();
  const [sending, setSending] = useState<{ value: FieldValue | null } | null>(null);
  const latest = useRef<{ value: FieldValue | null } | null>(null);
  /** Lo elegido que no se guardó. */
  const [failed, setFailed] = useState<{ value: FieldValue | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const value = sending === null ? field.value : sending.value;

  async function choose(next: FieldValue | null) {
    const busy = latest.current !== null;
    latest.current = { value: next };
    setSending(latest.current);
    setError(null);
    setFailed(null);
    if (busy) return;
    let reason: string | null;
    let sent: { value: FieldValue | null };
    do {
      sent = latest.current;
      reason = await onSave(sent.value);
    } while (latest.current !== sent);
    latest.current = null;
    setSending(null);
    if (reason === null) return;
    setError(problemText(reason, t("optionGone")));
    if (reason === "failed") setFailed(sent);
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {field.type === "checkbox" ? (
        <div className="flex flex-wrap items-center gap-x-4">
          <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
            <input
              id={id}
              type="checkbox"
              className="size-5 shrink-0"
              disabled={!hydrated}
              checked={value === true}
              onChange={(event) => void choose(event.target.checked)}
            />
            <Name>{field.name}</Name>
          </label>
          {value === null ? null : (
            <Button
              variant="ghost"
              aria-label={t("clearOf", { name: field.name })}
              onClick={() => {
                // El botón desaparece: el foco va a la casilla.
                document.getElementById(id)?.focus();
                void choose(null);
              }}
            >
              {t("clear")}
            </Button>
          )}
        </div>
      ) : (
        <>
          <label htmlFor={id} className="text-sm font-semibold">
            <Name>{field.name}</Name>
          </label>
          <select
            id={id}
            disabled={!hydrated}
            className="border-input bg-card min-h-12 w-full rounded-control border px-3"
            value={typeof value === "string" ? value : ""}
            onChange={(event) => void choose(event.target.value === "" ? null : event.target.value)}
          >
            <option value="">{t("noValue")}</option>
            {field.options.map((option) => (
              <option key={option.optionId} value={option.optionId} data-user-content>
                {option.name}
              </option>
            ))}
          </select>
        </>
      )}
      {error === null ? null : <FormMessage kind="error">{error}</FormMessage>}
      {failed === null ? null : (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => {
            // El botón desaparece: el foco va al control.
            document.getElementById(id)?.focus();
            void choose(failed.value);
          }}
        >
          {t("retrySave")}
        </Button>
      )}
    </div>
  );
}

const INVALID = { text: "textInvalid", number: "numberInvalid", date: "dateInvalid" } as const;

/** Texto, número o fecha; vacío, sin valor. */
function Line({ field, onSave }: { field: TaskField; onSave: SaveValue }) {
  const t = useTranslations("fields");
  const problemText = useProblemText();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stored =
    field.value === null
      ? ""
      : typeof field.value === "number"
        ? typedNumber(field.value)
        : String(field.value);
  const text = draft ?? stored;
  const dirty = text !== stored;
  useUnsaved(dirty);
  const kind = field.type as keyof typeof INVALID;
  const invalid = t(INVALID[kind]);

  /** Los botones desaparecen: el foco vuelve al campo. */
  function close() {
    setDraft(null);
    setError(null);
    document.getElementById(id)?.focus();
  }
  useFormEscape(form, () => {
    if (!busy) close();
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !dirty) return;
    const input = document.getElementById(id) as HTMLInputElement | null;
    const typed = text.trim();
    const value = typed === "" ? null : kind === "number" ? parseNumber(typed) : typed;
    // Una fecha a medio escribir llega vacía: guardarla borraría la que había.
    if (input?.validity.badInput === true || (value === null && typed !== "")) {
      setError(invalid);
      input?.focus();
      return;
    }
    setBusy(true);
    const reason = await onSave(value);
    setBusy(false);
    if (reason === null) close();
    else setError(problemText(reason, invalid));
  }

  return (
    <form ref={form} method="post" noValidate onSubmit={submit} className="flex min-w-0 flex-col">
      <TextField
        id={id}
        type={kind === "date" ? "date" : "text"}
        {...(kind === "number" ? { inputMode: "decimal" as const } : {})}
        {...(kind === "date" ? { max: "9999-12-31" } : {})}
        {...(kind === "text" ? { dir: "auto" as const } : {})}
        label={<Name>{field.name}</Name>}
        autoComplete="off"
        readOnly={busy}
        value={text}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        error={error ?? undefined}
      />
      {dirty ? (
        <div className="flex flex-wrap gap-2 pb-2">
          <Button type="submit" aria-disabled={busy} aria-label={t("saveOf", { name: field.name })}>
            {t(busy ? "saving" : "save")}
          </Button>
          <Button
            variant="ghost"
            aria-label={t("discardOf", { name: field.name })}
            onClick={() => {
              if (!busy) close();
            }}
          >
            {t("discard")}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
