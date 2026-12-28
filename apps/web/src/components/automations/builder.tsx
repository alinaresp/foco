"use client";

// El constructor de una regla (FLUJO §22): «Cuando» el disparador, «Si» se cumplen todas las condiciones,
// «Hacer» las acciones en orden. Solo ofrece lo que se puede guardar; `core` lo vuelve a comprobar.
import type { Automation, AutomationOptions } from "@foco/core";
import {
  ACTIONS_PER_RULE,
  type AutomationRule,
  automationName,
  CONDITIONS_PER_RULE,
  CRON_LAST_DAY,
  CRON_WEEKDAYS,
  PEOPLE_PER_ACTION,
  TEMPLATE_VARIABLES,
} from "@foco/core/automation-forms";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { smallIconButton } from "../task/line-form";
import { useUnsaved } from "../task/unsaved";
import { Button } from "../ui/button";
import { TextField } from "../ui/text-field";
import {
  type ActionDraft,
  ACTIONS,
  ANYWHERE,
  CATEGORIES,
  categoryPlace,
  type ConditionDraft,
  CONDITIONS,
  EVERY,
  forOtherProject,
  newAction,
  newCondition,
  newRule,
  type RuleDraft,
  toDraft,
  toRule,
  type TriggerDraft,
  TRIGGERS,
  WEEKDAY_NAME,
} from "./draft";
import { useAutomationProblem } from "./problem";

export interface Project {
  projectId: string;
  name: string;
}
/** Lo que se guarda; `null` si se guardó, o la razón. */
export type SaveRule = (input: {
  projectId: string;
  name: string;
  rule: AutomationRule;
}) => Promise<string | null>;

interface Choice {
  value: string;
  name: string;
  /** Lo escribió alguien: no sale del catálogo. */
  user?: boolean;
}

function Choose({
  id,
  label,
  value,
  choices,
  describedBy,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  choices: readonly Choice[];
  describedBy?: string | undefined;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("automations.builder");
  // Lo elegido pudo borrarse con esto abierto: se ve que falta por elegir.
  const chosen = choices.some((one) => one.value === value) ? value : "";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <select
        id={id}
        className="border-input bg-card aria-invalid:border-destructive min-h-12 w-full rounded-control border px-3"
        value={chosen}
        aria-invalid={describedBy === undefined ? undefined : true}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
      >
        {chosen === "" ? (
          <option value="" disabled>
            {t("choose")}
          </option>
        ) : null}
        {choices.map((one) => (
          <option
            key={one.value}
            value={one.value}
            {...(one.user === true ? { "data-user-content": "" } : {})}
          >
            {one.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Las categorías, que valen en cualquier tablero, y cada columna con el suyo. */
function usePlaces(options: AutomationOptions): Choice[] {
  const t = useTranslations("automations");
  const category = useTranslations("board.category");
  return useMemo(
    () => [
      ...CATEGORIES.map((one) => ({
        value: categoryPlace(one),
        name: t("anyIn", { category: category(one) }),
      })),
      ...options.boards.flatMap((board) =>
        board.columns.map((column) => ({
          value: column.columnId,
          name: `${board.name} · ${column.name}`,
          user: true,
        })),
      ),
    ],
    [category, options.boards, t],
  );
}

const fieldChoices = ({ fields }: AutomationOptions): Choice[] =>
  fields.map(({ fieldId, name }) => ({ value: fieldId, name, user: true }));
const tagChoices = ({ tags }: AutomationOptions): Choice[] =>
  tags.map(({ tagId, name }) => ({ value: tagId, name, user: true }));

interface PartProps<T> {
  draft: T;
  options: AutomationOptions;
  /** Prefijo de sus ids; el primer control se llama así. */
  id: string;
  errorId: string | undefined;
  onChange: (next: T) => void;
}

const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));

function SchedulePart({
  draft,
  id,
  onChange,
}: Pick<PartProps<TriggerDraft>, "draft" | "id" | "onChange">) {
  const t = useTranslations("automations.builder");
  const weekday = useTranslations("task.repeat.weekday");
  return (
    <>
      <Choose
        id={`${id}-cada`}
        label={t("every")}
        value={draft.every}
        choices={EVERY.map((one) => ({ value: one, name: t(`everyOne.${one}`) }))}
        onChange={(value) =>
          onChange({ ...draft, every: EVERY.find((one) => one === value) ?? draft.every })
        }
      />
      {draft.every === "month" ? (
        <Choose
          id={`${id}-dia`}
          label={t("monthDay")}
          value={draft.monthDay}
          choices={[
            ...MONTH_DAYS.map((day) => ({ value: day, name: day, user: true })),
            { value: CRON_LAST_DAY, name: t("lastDay") },
          ]}
          onChange={(monthDay) => onChange({ ...draft, monthDay })}
        />
      ) : null}
      <TextField
        id={`${id}-hora`}
        label={t("time")}
        type="time"
        value={draft.time}
        onChange={(event) => onChange({ ...draft, time: event.target.value })}
      />
      {draft.every === "week" ? (
        <fieldset className="flex min-w-0 flex-col gap-1 sm:col-span-2">
          <legend className="text-sm font-semibold">{t("weekdays")}</legend>
          <div className="flex flex-wrap gap-x-4">
            {CRON_WEEKDAYS.map((day) => (
              <label key={day} className="flex min-h-11 min-w-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-5 shrink-0"
                  checked={draft.weekdays.includes(day)}
                  onChange={(event) => {
                    const rest = draft.weekdays.filter((one) => one !== day);
                    onChange({ ...draft, weekdays: event.target.checked ? [...rest, day] : rest });
                  }}
                />
                {weekday(WEEKDAY_NAME[day])}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
    </>
  );
}

function TriggerPart({ draft, options, id, errorId, onChange }: PartProps<TriggerDraft>) {
  const t = useTranslations("automations.builder");
  const places = usePlaces(options);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Choose
        id={id}
        label={t("trigger")}
        value={draft.type}
        describedBy={errorId}
        choices={TRIGGERS.map((one) => ({ value: one, name: t(`triggers.${one}`) }))}
        onChange={(value) =>
          onChange({ ...draft, type: TRIGGERS.find((one) => one === value) ?? draft.type })
        }
      />
      {draft.type === "column_changed" ? (
        <Choose
          id={`${id}-columna`}
          label={t("toColumn")}
          value={draft.place}
          choices={[{ value: ANYWHERE, name: t("anyColumn") }, ...places]}
          onChange={(place) => onChange({ ...draft, place })}
        />
      ) : null}
      {draft.type === "field_changed" ? (
        <Choose
          id={`${id}-campo`}
          label={t("field")}
          value={draft.fieldId}
          choices={fieldChoices(options)}
          onChange={(fieldId) => onChange({ ...draft, fieldId })}
        />
      ) : null}
      {draft.type === "schedule" ? (
        <SchedulePart draft={draft} id={id} onChange={onChange} />
      ) : null}
      {draft.type === "schedule" || draft.type === "due_soon" ? (
        <p className="text-muted-foreground text-sm sm:col-span-2">{t(`about.${draft.type}`)}</p>
      ) : null}
    </div>
  );
}

function ConditionPart({ draft, options, id, errorId, onChange }: PartProps<ConditionDraft>) {
  const t = useTranslations("automations.builder");
  const fields = useTranslations("fields");
  const priority = useTranslations("automations.priority");
  const places = usePlaces(options);
  const field = options.fields.find(({ fieldId }) => fieldId === draft.fieldId);
  const value = (next: string) => onChange({ ...draft, value: next });
  return (
    <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
      <Choose
        id={id}
        label={t("condition")}
        value={draft.type}
        describedBy={errorId}
        choices={CONDITIONS.map((one) => ({ value: one, name: t(`conditions.${one}`) }))}
        onChange={(next) =>
          onChange({ ...draft, type: CONDITIONS.find((one) => one === next) ?? draft.type })
        }
      />
      {draft.type === "priority" ? (
        <Choose
          id={`${id}-prioridad`}
          label={t("value")}
          value={draft.priority}
          choices={(["none", "low", "medium", "high", "urgent"] as const).map((one) => ({
            value: one,
            name: priority(one),
          }))}
          onChange={(next) => onChange({ ...draft, priority: next })}
        />
      ) : null}
      {draft.type === "column" ? (
        <Choose
          id={`${id}-columna`}
          label={t("column")}
          value={draft.place}
          choices={places}
          onChange={(place) => onChange({ ...draft, place })}
        />
      ) : null}
      {draft.type === "board" ? (
        <Choose
          id={`${id}-tablero`}
          label={t("board")}
          value={draft.boardId}
          choices={options.boards.map(({ boardId, name }) => ({
            value: boardId,
            name,
            user: true,
          }))}
          onChange={(boardId) => onChange({ ...draft, boardId })}
        />
      ) : null}
      {draft.type === "tag" ? (
        <Choose
          id={`${id}-tag`}
          label={t("tag")}
          value={draft.tagId}
          choices={tagChoices(options)}
          onChange={(tagId) => onChange({ ...draft, tagId })}
        />
      ) : null}
      {draft.type === "field" ? (
        <Choose
          id={`${id}-campo`}
          label={t("field")}
          value={draft.fieldId}
          choices={fieldChoices(options)}
          // El valor era de otro campo.
          onChange={(fieldId) => onChange({ ...draft, fieldId, value: "" })}
        />
      ) : null}
      {draft.type !== "field" || field === undefined ? null : field.type === "checkbox" ||
        field.type === "select" ? (
        <Choose
          id={`${id}-valor`}
          label={t("value")}
          value={draft.value}
          choices={
            field.type === "checkbox"
              ? [
                  { value: "true", name: fields("yes") },
                  { value: "false", name: fields("no") },
                ]
              : field.options.map(({ optionId, name }) => ({ value: optionId, name, user: true }))
          }
          onChange={value}
        />
      ) : (
        <TextField
          id={`${id}-valor`}
          label={t("value")}
          type={field.type === "date" ? "date" : "text"}
          inputMode={field.type === "number" ? "decimal" : undefined}
          autoComplete="off"
          dir="auto"
          value={draft.value}
          onChange={(event) => value(event.target.value)}
        />
      )}
    </div>
  );
}

function PeopleChecks({
  legend,
  options,
  userIds,
  onChange,
}: {
  legend: string;
  options: AutomationOptions;
  userIds: readonly string[];
  onChange: (userIds: string[]) => void;
}) {
  const t = useTranslations("automations.builder");
  const full = userIds.length >= PEOPLE_PER_ACTION;
  const gone = userIds.filter((id) => !options.people.some(({ userId }) => userId === id));
  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="text-sm font-semibold">{legend}</legend>
      <div className="flex max-h-60 flex-col overflow-y-auto">
        {gone.map((userId) => (
          <label key={userId} className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              checked
              onChange={() => onChange(userIds.filter((other) => other !== userId))}
            />
            {t("personGone")}
          </label>
        ))}
        {options.people.map(({ userId, name, handle }) => {
          const checked = userIds.includes(userId);
          return (
            <label key={userId} className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="size-5 shrink-0"
                checked={checked}
                disabled={!checked && full}
                onChange={() =>
                  onChange(
                    checked ? userIds.filter((other) => other !== userId) : [...userIds, userId],
                  )
                }
              />
              <bdi className="wrap-anywhere" data-user-content>
                {name}
              </bdi>
              <span className="text-muted-foreground wrap-anywhere" data-user-content>
                {`@${handle}`}
              </span>
            </label>
          );
        })}
      </div>
      {full ? (
        <p className="text-muted-foreground text-sm">
          {t("peopleLimit", { count: PEOPLE_PER_ACTION })}
        </p>
      ) : null}
    </fieldset>
  );
}

function ActionPart({ draft, options, id, errorId, onChange }: PartProps<ActionDraft>) {
  const t = useTranslations("automations.builder");
  const places = usePlaces(options);
  const text = useRef<HTMLTextAreaElement>(null);
  /** Dónde queda el cursor tras insertar una variable. */
  const cursor = useRef<number | null>(null);
  useEffect(() => {
    if (cursor.current === null) return;
    text.current?.focus();
    text.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  });
  const insert = (variable: string) => {
    const written = `{{${variable}}}`;
    const { template } = draft;
    const from = text.current?.selectionStart ?? template.length;
    const to = text.current?.selectionEnd ?? from;
    cursor.current = from + written.length;
    onChange({ ...draft, template: template.slice(0, from) + written + template.slice(to) });
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Choose
          id={id}
          label={t("action")}
          value={draft.type}
          describedBy={errorId}
          choices={ACTIONS.map((one) => ({ value: one, name: t(`actions.${one}`) }))}
          onChange={(next) =>
            onChange({ ...draft, type: ACTIONS.find((one) => one === next) ?? draft.type })
          }
        />
        {draft.type === "move" ? (
          <Choose
            id={`${id}-columna`}
            label={t("column")}
            value={draft.place}
            choices={places}
            onChange={(place) => onChange({ ...draft, place })}
          />
        ) : null}
        {draft.type === "add_tag" ? (
          <Choose
            id={`${id}-tag`}
            label={t("tag")}
            value={draft.tagId}
            choices={tagChoices(options)}
            onChange={(tagId) => onChange({ ...draft, tagId })}
          />
        ) : null}
      </div>
      {draft.type === "comment" ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-texto`} className="text-sm font-semibold">
            {t("comment")}
          </label>
          <textarea
            ref={text}
            id={`${id}-texto`}
            rows={3}
            dir="auto"
            className="border-input bg-card rounded-control border px-3 py-2"
            value={draft.template}
            onChange={(event) => onChange({ ...draft, template: event.target.value })}
            data-user-content
          />
          <fieldset aria-label={t("insert")} className="flex min-w-0 flex-wrap items-center gap-1">
            <span aria-hidden="true" className="text-muted-foreground text-sm">
              {t("insert")}
            </span>
            {TEMPLATE_VARIABLES.map((variable) => (
              <Button key={variable} variant="ghost" onClick={() => insert(variable)}>
                {t(`variables.${variable}`)}
              </Button>
            ))}
          </fieldset>
        </div>
      ) : null}
      {draft.type === "notify" ? (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="size-5 shrink-0"
            checked={draft.assignees}
            onChange={(event) => onChange({ ...draft, assignees: event.target.checked })}
          />
          {t("assignees")}
        </label>
      ) : null}
      {draft.type === "assign" || draft.type === "notify" ? (
        <PeopleChecks
          legend={t("people")}
          options={options}
          userIds={draft.userIds}
          onChange={(userIds) => onChange({ ...draft, userIds })}
        />
      ) : null}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="border-border flex min-w-0 flex-col gap-3 rounded-surface border p-4">
      <legend className="px-1 font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

function Row({
  title,
  remove,
  onRemove,
  children,
}: {
  title: string;
  remove: string;
  /** Sin él, es la única y no se puede quitar. */
  onRemove: (() => void) | null;
  children: ReactNode;
}) {
  return (
    <li>
      <fieldset aria-label={title} className="flex min-w-0 items-start gap-2">
        {children}
        {onRemove === null ? null : (
          <button type="button" className={smallIconButton} aria-label={remove} onClick={onRemove}>
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
      </fieldset>
    </li>
  );
}

export function Builder({
  automation,
  projects,
  save,
  onClose,
}: {
  /** `null`, una nueva. */
  automation: Automation | null;
  projects: readonly Project[];
  save: SaveRule;
  onClose: () => void;
}) {
  const t = useTranslations("automations.builder");
  const trpc = useTRPC();
  const problemText = useAutomationProblem();
  const id = useId();
  const [projectId, setProjectId] = useState(
    automation?.projectId ?? (projects.length === 1 ? projects[0]!.projectId : ""),
  );
  const [name, setName] = useState(automation?.name ?? "");
  /** `null` mientras no se toca nada. */
  const [changed, setChanged] = useState<RuleDraft | null>(null);
  const [busy, setBusy] = useState(false);
  /** Qué falta o por qué no se guardó. */
  const [wrong, setWrong] = useState<{ at: string; text: string } | null>(null);
  const { data: options, ...query } = useQuery({
    ...trpc.automations.options.queryOptions({ projectId }),
    enabled: projectId !== "",
    staleTime: 0,
  });
  useUnsaved(changed !== null || name !== (automation?.name ?? ""));

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const nextId = useRef(1000);
  /** El control al que va el foco tras añadir o quitar una fila. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (focusNext.current === null) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  const saved = automation?.rule ?? null;
  const opened = useMemo(
    () => (saved === null || options === undefined ? newRule() : toDraft(saved, options)),
    [options, saved],
  );
  const draft = changed ?? opened;
  const change = (part: Partial<RuleDraft>) => {
    setWrong(null);
    setChanged({ ...draft, ...part });
  };
  const errorId = `${id}-error`;
  const errorAt = (part: string) => (wrong?.at === part ? errorId : undefined);
  const message = (part: string) =>
    wrong?.at === part ? (
      <div id={errorId}>
        <FormMessage kind="error">{wrong.text}</FormMessage>
      </div>
    ) : null;
  const point = (at: string, text: string) => {
    setWrong({ at, text });
    document.getElementById(`${id}-${at}`)?.focus();
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || options === undefined) return;
    const named = automationName.safeParse(name);
    if (!named.success) {
      point("name", problemText("name_invalid"));
      return;
    }
    const result = toRule(draft, options);
    if ("unfinished" in result) {
      point(result.unfinished, t(result.elsewhere ? "elsewhere" : "unfinished"));
      return;
    }
    setBusy(true);
    setWrong(null);
    const reason = await save({ projectId, name: named.data, rule: result.rule });
    // Guardada, quien la abrió ya ha cerrado esto.
    if (reason === null) return;
    setBusy(false);
    point("form", problemText(reason));
  }

  const { trigger, conditions, actions } = draft;
  return (
    <form
      method="post"
      noValidate
      onSubmit={submit}
      aria-labelledby={`${id}-titulo`}
      className="flex max-w-3xl flex-col gap-4"
    >
      <h2 id={`${id}-titulo`} ref={heading} tabIndex={-1} className="text-lg font-semibold">
        {t(automation === null ? "newTitle" : "editTitle")}
      </h2>
      {/* Mientras se guarda no se cambia: lo escrito después se perdería al cerrarse. */}
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
        <TextField
          id={`${id}-name`}
          label={t("name")}
          autoComplete="off"
          dir="auto"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setWrong(null);
          }}
          error={wrong?.at === "name" ? wrong.text : undefined}
        />
        {automation === null ? (
          <Choose
            id={`${id}-project`}
            label={t("project")}
            value={projectId}
            choices={projects.map((one) => ({ value: one.projectId, name: one.name, user: true }))}
            onChange={(next) => {
              setProjectId(next);
              setWrong(null);
              if (changed !== null) setChanged(forOtherProject(changed));
            }}
          />
        ) : null}
        {projectId === "" ? (
          <p className="text-muted-foreground">{t("projectFirst")}</p>
        ) : options === undefined ? (
          query.isError && !query.isFetching ? (
            <>
              <FormMessage kind="error">{t("loadFailed")}</FormMessage>
              <Button
                variant="secondary"
                className="self-start"
                onClick={() => void query.refetch()}
              >
                {t("retry")}
              </Button>
            </>
          ) : (
            <output className="text-muted-foreground">{t("loading")}</output>
          )
        ) : (
          <>
            <Group title={t("when")}>
              <TriggerPart
                draft={trigger}
                options={options}
                id={`${id}-trigger`}
                errorId={errorAt("trigger")}
                onChange={(next) => change({ trigger: next })}
              />
              {message("trigger")}
            </Group>
            <Group title={t("if")}>
              {conditions.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t("noConditions")}</p>
              ) : (
                <ul className="flex flex-col gap-4">
                  {conditions.map((one, at) => (
                    <Row
                      key={one.id}
                      title={t("conditionNumber", { number: at + 1 })}
                      remove={t("removeCondition", { number: at + 1 })}
                      onRemove={() => {
                        focusNext.current = `${id}-add-condition`;
                        change({ conditions: conditions.filter((other) => other !== one) });
                      }}
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <ConditionPart
                          draft={one}
                          options={options}
                          id={`${id}-condition-${one.id}`}
                          errorId={errorAt(`condition-${one.id}`)}
                          onChange={(next) =>
                            change({
                              conditions: conditions.map((other) => (other === one ? next : other)),
                            })
                          }
                        />
                        {message(`condition-${one.id}`)}
                      </div>
                    </Row>
                  ))}
                </ul>
              )}
              <Button
                id={`${id}-add-condition`}
                variant="secondary"
                className="self-start"
                aria-disabled={conditions.length >= CONDITIONS_PER_RULE}
                onClick={() => {
                  if (conditions.length >= CONDITIONS_PER_RULE) return;
                  const next = (nextId.current += 1);
                  focusNext.current = `${id}-condition-${next}`;
                  change({ conditions: [...conditions, newCondition(next)] });
                }}
              >
                <Plus aria-hidden="true" className="size-4" />
                {t("addCondition")}
              </Button>
            </Group>
            <Group title={t("do")}>
              <ol className="flex flex-col gap-4">
                {actions.map((one, at) => (
                  <Row
                    key={one.id}
                    title={t("actionNumber", { number: at + 1 })}
                    remove={t("removeAction", { number: at + 1 })}
                    onRemove={
                      actions.length === 1
                        ? null
                        : () => {
                            focusNext.current = `${id}-add-action`;
                            change({ actions: actions.filter((other) => other !== one) });
                          }
                    }
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      <ActionPart
                        draft={one}
                        options={options}
                        id={`${id}-action-${one.id}`}
                        errorId={errorAt(`action-${one.id}`)}
                        onChange={(next) =>
                          change({
                            actions: actions.map((other) => (other === one ? next : other)),
                          })
                        }
                      />
                      {message(`action-${one.id}`)}
                    </div>
                  </Row>
                ))}
              </ol>
              <Button
                id={`${id}-add-action`}
                variant="secondary"
                className="self-start"
                aria-disabled={actions.length >= ACTIONS_PER_RULE}
                onClick={() => {
                  if (actions.length >= ACTIONS_PER_RULE) return;
                  const next = (nextId.current += 1);
                  focusNext.current = `${id}-action-${next}`;
                  change({ actions: [...actions, newAction(next)] });
                }}
              >
                <Plus aria-hidden="true" className="size-4" />
                {t("addAction")}
              </Button>
            </Group>
            <p className="text-muted-foreground text-sm">{t("permissions")}</p>
          </>
        )}
      </fieldset>
      <div aria-live="polite">{message("form")}</div>
      <div className="flex flex-wrap gap-2">
        <Button
          id={`${id}-form`}
          type="submit"
          aria-disabled={busy || options === undefined}
          aria-describedby={errorAt("form")}
        >
          {t(busy ? "saving" : automation === null ? "activate" : "save")}
        </Button>
        <Button
          variant="ghost"
          aria-disabled={busy}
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
