"use client";

// Repetir una tarea (FLUJO §23): cada cuánto, qué día y cuándo se crea la siguiente. Se dice en una línea y se
// cambia en un formulario que se abre debajo.
import type { TaskDetail } from "@foco/core";
import {
  FREQUENCIES,
  type Frequency,
  INTERVAL_MAX,
  LAST_DAY,
  RECURRENCE_MODES,
  type RecurrenceMode,
  ruleText,
  type Weekday,
  WEEKDAYS,
} from "@foco/core/recurrence-forms";
import { useMutation } from "@tanstack/react-query";
import { Repeat } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useHydrated } from "../account/use-hydrated";
import { useTRPC } from "../api/trpc";
import { formatDay } from "../board/format";
import { Button } from "../ui/button";
import { TextField } from "../ui/text-field";
import { useProblemText } from "./problems";
import { SectionHeading } from "./section-heading";
import { useFormEscape, useUnsaved } from "./unsaved";
import type { Save } from "./use-task";

type Recurrence = NonNullable<TaskDetail["recurrence"]>;
const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));
const LIST = new Intl.ListFormat("es");
const selectClass = "border-input bg-card min-h-12 w-full rounded-control border px-3";

function Summary({ recurrence }: { recurrence: Recurrence }) {
  const t = useTranslations("task.repeat");
  const { rule, mode, nextDate } = recurrence;
  const { freq, interval, weekdays, monthDay } = rule;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Repeat aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
        <span>{interval === 1 ? t(`one.${freq}`) : t(`many.${freq}`, { n: interval })}</span>
        {weekdays.length === 0 ? null : (
          <span>
            {t("onWeekdays", { days: LIST.format(weekdays.map((day) => t(`weekday.${day}`))) })}
          </span>
        )}
        {monthDay === null ? null : (
          <span>{monthDay === LAST_DAY ? t("onLastDay") : t("onMonthDay", { day: monthDay })}</span>
        )}
      </p>
      <p className="text-muted-foreground">
        {t(`next.${mode}`, { date: formatDay(nextDate, null) })}
      </p>
    </div>
  );
}

export function TaskRepeat({ task, save }: { task: TaskDetail; save: Save }) {
  const t = useTranslations("task.repeat");
  const trpc = useTRPC();
  const hydrated = useHydrated();
  const problemText = useProblemText();
  const id = useId();
  const clear = useMutation(trpc.recurrences.clear.mutationOptions());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Al cerrar, el foco vuelve al botón que lo abrió.
  const opened = useRef(false);
  useEffect(() => {
    if (!open && opened.current) document.getElementById(`${id}-abrir`)?.focus();
    opened.current = open;
  }, [open, id]);

  const { recurrence, allowed, taskId } = task;
  if (recurrence === null && !allowed.repeat) return null;
  return (
    <section aria-label={t("title")} className="flex flex-col items-start gap-2">
      <SectionHeading>{t("title")}</SectionHeading>
      {recurrence === null ? null : <Summary recurrence={recurrence} />}
      {!allowed.repeat ? null : open ? (
        <RepeatForm id={id} task={task} save={save} onClose={() => setOpen(false)} />
      ) : (
        <>
          <div aria-live="polite">
            {error === null ? null : <FormMessage kind="error">{error}</FormMessage>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              id={`${id}-abrir`}
              variant="secondary"
              disabled={!hydrated}
              onClick={() => {
                setError(null);
                setOpen(true);
              }}
            >
              {t(recurrence === null ? "open" : "change")}
            </Button>
            {recurrence === null ? null : (
              <Button
                variant="ghost"
                disabled={!hydrated}
                aria-disabled={busy}
                onClick={() => {
                  if (busy) return;
                  setBusy(true);
                  setError(null);
                  void save(() =>
                    clear.mutateAsync({ taskId, seriesId: recurrence.seriesId }),
                  ).then((reason) => {
                    setBusy(false);
                    if (reason !== null) setError(problemText(reason));
                    // Este botón se va.
                    document.getElementById(`${id}-abrir`)?.focus();
                  });
                }}
              >
                {t("stop")}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function RepeatForm({
  id,
  task,
  save,
  onClose,
}: {
  id: string;
  task: TaskDetail;
  save: Save;
  onClose: () => void;
}) {
  const t = useTranslations("task.repeat");
  const trpc = useTRPC();
  const problemText = useProblemText();
  const set = useMutation(trpc.recurrences.set.mutationOptions());
  // La que había al abrirlo: si mientras tanto pasa a la siguiente tarea, no se empieza otra aquí.
  const [stored] = useState(task.recurrence);
  const seriesId = stored?.seriesId ?? null;
  const [freq, setFreq] = useState<Frequency>(stored?.rule.freq ?? "WEEKLY");
  const [interval, setEvery] = useState(String(stored?.rule.interval ?? 1));
  const [weekdays, setWeekdays] = useState<readonly Weekday[]>(stored?.rule.weekdays ?? []);
  /** Vacío, el de la fecha de la tarea. */
  const [monthDay, setMonthDay] = useState(String(stored?.rule.monthDay ?? ""));
  const [mode, setMode] = useState<RecurrenceMode>(stored?.mode ?? "done");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useUnsaved(touched);
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);
  const form = useRef<HTMLFormElement>(null);
  useFormEscape(form, () => {
    if (!busy) onClose();
  });
  const edited = () => {
    setTouched(true);
    setError(null);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const every = interval.trim();
    if (!/^\d{1,2}$/.test(every) || Number(every) < 1) {
      setError(t("intervalInvalid"));
      document.getElementById(`${id}-cada`)?.focus();
      return;
    }
    const rrule = ruleText({
      freq,
      interval: Number(every),
      weekdays: freq === "WEEKLY" ? WEEKDAYS.filter((day) => weekdays.includes(day)) : [],
      monthDay: freq === "MONTHLY" && monthDay !== "" ? Number(monthDay) : null,
    });
    setBusy(true);
    const reason = await save(() =>
      set.mutateAsync({ taskId: task.taskId, rrule, mode, seriesId }),
    );
    setBusy(false);
    if (reason === null) onClose();
    else setError(problemText(reason));
  }

  return (
    <form
      ref={form}
      method="post"
      noValidate
      onSubmit={submit}
      aria-label={t("title")}
      className="border-border flex w-full flex-col gap-3 rounded-surface border p-4"
    >
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-unidad`} className="text-sm font-semibold">
              {t("unit")}
            </label>
            <select
              ref={first}
              id={`${id}-unidad`}
              className={selectClass}
              value={freq}
              onChange={(event) => {
                edited();
                setFreq(FREQUENCIES.find((one) => one === event.target.value) ?? freq);
              }}
            >
              {FREQUENCIES.map((one) => (
                <option key={one} value={one}>
                  {t(`units.${one}`)}
                </option>
              ))}
            </select>
          </div>
          <TextField
            id={`${id}-cada`}
            label={t("interval")}
            type="number"
            min={1}
            max={INTERVAL_MAX}
            inputMode="numeric"
            autoComplete="off"
            value={interval}
            onChange={(event) => {
              edited();
              setEvery(event.target.value);
            }}
          />
        </div>
        {freq === "WEEKLY" ? (
          <fieldset aria-describedby={`${id}-dias`} className="flex min-w-0 flex-col gap-1">
            <legend className="text-sm font-semibold">{t("weekdays")}</legend>
            <div className="flex flex-wrap gap-x-4">
              {WEEKDAYS.map((day) => (
                <label key={day} className="flex min-h-11 min-w-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={weekdays.includes(day)}
                    onChange={(event) => {
                      edited();
                      const rest = weekdays.filter((one) => one !== day);
                      setWeekdays(event.target.checked ? [...rest, day] : rest);
                    }}
                  />
                  {t(`weekday.${day}`)}
                </label>
              ))}
            </div>
            <p id={`${id}-dias`} className="text-muted-foreground text-sm">
              {t("weekdaysHint")}
            </p>
          </fieldset>
        ) : null}
        {freq === "MONTHLY" ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-dia`} className="text-sm font-semibold">
              {t("monthDay")}
            </label>
            <select
              id={`${id}-dia`}
              aria-describedby={`${id}-dia-ayuda`}
              className={selectClass}
              value={monthDay}
              onChange={(event) => {
                edited();
                setMonthDay(event.target.value);
              }}
            >
              <option value="">{t("monthDaySame")}</option>
              {DAYS.map((day) => (
                <option key={day} value={day} data-user-content>
                  {day}
                </option>
              ))}
              <option value={String(LAST_DAY)}>{t("monthDayLast")}</option>
            </select>
            <p id={`${id}-dia-ayuda`} className="text-muted-foreground text-sm">
              {t("monthDayHint")}
            </p>
          </div>
        ) : null}
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-cuando`} className="text-sm font-semibold">
            {t("mode")}
          </label>
          <select
            id={`${id}-cuando`}
            className={selectClass}
            value={mode}
            onChange={(event) => {
              edited();
              setMode(RECURRENCE_MODES.find((one) => one === event.target.value) ?? mode);
            }}
          >
            {RECURRENCE_MODES.map((one) => (
              <option key={one} value={one}>
                {t(`modes.${one}`)}
              </option>
            ))}
          </select>
        </div>
      </fieldset>
      <div aria-live="polite">
        {error === null ? null : <FormMessage kind="error">{error}</FormMessage>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" aria-disabled={busy}>
          {t(busy ? "saving" : "save")}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            if (!busy) onClose();
          }}
        >
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
