"use client";

// Lo que dice una regla, para leerlo: «Cuando / Si / Hacer».
import type { AutomationOptions } from "@foco/core";
import type {
  AutomationAction,
  AutomationCondition,
  AutomationPlace,
  AutomationRule,
  AutomationTrigger,
} from "@foco/core/automation-forms";
import { CRON_LAST_DAY, parseCron } from "@foco/core/automation-forms";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { FieldText } from "../fields/field-value";
import { clock, WEEKDAY_NAME } from "./draft";

const LIST = new Intl.ListFormat("es");

/** Un nombre que puso alguien; sin él, lo que se eligió ya no existe. */
function Named({ children }: { children: string | undefined }) {
  const t = useTranslations("automations");
  if (children === undefined) return <span className="text-destructive-text">{t("missing")}</span>;
  return (
    <bdi className="font-semibold" data-user-content>
      {children}
    </bdi>
  );
}

function Place({ place, options }: { place: AutomationPlace; options: AutomationOptions }) {
  const t = useTranslations("automations");
  const category = useTranslations("board.category");
  if ("category" in place) {
    return <span>{t("anyIn", { category: category(place.category) })}</span>;
  }
  const board = options.boards.find((one) =>
    one.columns.some(({ columnId }) => columnId === place.columnId),
  );
  const column = board?.columns.find(({ columnId }) => columnId === place.columnId);
  return (
    <Named>
      {board === undefined || column === undefined ? undefined : `${board.name} · ${column.name}`}
    </Named>
  );
}

function People({ userIds, options }: { userIds: readonly string[]; options: AutomationOptions }) {
  return userIds.map((userId, at) => (
    <span key={userId}>
      {at === 0 ? null : (
        <span aria-hidden="true" data-user-content>
          {", "}
        </span>
      )}
      <Named>{options.people.find((person) => person.userId === userId)?.name}</Named>
    </span>
  ));
}

function ScheduleText({ cron }: { cron: string }) {
  const t = useTranslations("automations.says");
  const weekday = useTranslations("task.repeat.weekday");
  const schedule = parseCron(cron);
  if (schedule === null) return null;
  const { hour, minute, weekdays, monthDay } = schedule;
  const time = clock(hour, minute);
  const days = LIST.format(weekdays.map((day) => weekday(WEEKDAY_NAME[day])));
  return (
    <span>
      {weekdays.length > 0
        ? t("weekly", { days, time })
        : monthDay === null
          ? t("daily", { time })
          : monthDay === CRON_LAST_DAY
            ? t("monthlyLast", { time })
            : t("monthly", { day: monthDay, time })}
    </span>
  );
}

function Trigger({ trigger, options }: { trigger: AutomationTrigger; options: AutomationOptions }) {
  const t = useTranslations("automations.says");
  if (trigger.type === "task_created") return <span>{t("task_created")}</span>;
  if (trigger.type === "due_soon") return <span>{t("due_soon")}</span>;
  if (trigger.type === "schedule") return <ScheduleText cron={trigger.cron} />;
  if (trigger.type === "field_changed") {
    const field = options.fields.find(({ fieldId }) => fieldId === trigger.fieldId);
    return (
      <>
        <span>{t("field_changed")}</span> <Named>{field?.name}</Named>
      </>
    );
  }
  if (trigger.to === null) return <span>{t("column_changed")}</span>;
  return (
    <>
      <span>{t("arrives")}</span> <Place place={trigger.to} options={options} />
    </>
  );
}

function Condition({
  condition,
  options,
}: {
  condition: AutomationCondition;
  options: AutomationOptions;
}) {
  const t = useTranslations("automations.says");
  const priority = useTranslations("automations.priority");
  switch (condition.type) {
    case "priority":
      return (
        <>
          <span>{t("priority")}</span> <span>{priority(condition.priority)}</span>
        </>
      );
    case "column":
      return (
        <>
          <span>{t("column")}</span> <Place place={condition.in} options={options} />
        </>
      );
    case "board":
      return (
        <>
          <span>{t("board")}</span>{" "}
          <Named>{options.boards.find(({ boardId }) => boardId === condition.boardId)?.name}</Named>
        </>
      );
    case "tag":
      return (
        <>
          <span>{t("tag")}</span>{" "}
          <Named>{options.tags.find(({ tagId }) => tagId === condition.tagId)?.name}</Named>
        </>
      );
    case "field": {
      const field = options.fields.find(({ fieldId }) => fieldId === condition.fieldId);
      const { value } = condition;
      const gone =
        field?.type === "select" && !field.options.some(({ optionId }) => optionId === value);
      return (
        <>
          <span>{t("field")}</span> <Named>{field?.name}</Named>{" "}
          {field === undefined ? null : (
            <>
              <span>{t("equals")}</span>{" "}
              {gone ? <Named>{undefined}</Named> : <FieldText field={field} value={value} />}
            </>
          )}
        </>
      );
    }
  }
}

function Action({ action, options }: { action: AutomationAction; options: AutomationOptions }) {
  const t = useTranslations("automations.says");
  switch (action.type) {
    case "move":
      return (
        <>
          <span>{t("move")}</span> <Place place={action.to} options={options} />
        </>
      );
    case "assign":
      return (
        <>
          <span>{t("assign")}</span> <People userIds={action.userIds} options={options} />
        </>
      );
    case "add_tag":
      return (
        <>
          <span>{t("add_tag")}</span>{" "}
          <Named>{options.tags.find(({ tagId }) => tagId === action.tagId)?.name}</Named>
        </>
      );
    case "comment":
      return (
        <>
          <span>{t("comment")}</span>{" "}
          <span dir="auto" className="whitespace-pre-line" data-user-content>
            {action.template}
          </span>
        </>
      );
    case "notify":
      return (
        <>
          {action.assignees ? <span>{t("notifyAssignees")}</span> : null}{" "}
          {action.userIds.length === 0 ? null : (
            <>
              <span>{t(action.assignees ? "notifyAlso" : "notify")}</span>{" "}
              <People userIds={action.userIds} options={options} />
            </>
          )}
        </>
      );
  }
}

function Part({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

export function RuleSummary({
  rule,
  options,
}: {
  rule: AutomationRule;
  options: AutomationOptions;
}) {
  const t = useTranslations("automations");
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      <Part name={t("when")}>
        <Trigger trigger={rule.trigger} options={options} />
      </Part>
      {rule.conditions.length === 0 ? null : (
        <Part name={t("if")}>
          <ul className="flex flex-col gap-1">
            {rule.conditions.map((condition, at) => (
              <li key={at}>
                <Condition condition={condition} options={options} />
              </li>
            ))}
          </ul>
        </Part>
      )}
      <Part name={t("do")}>
        <ol className="flex flex-col gap-1">
          {rule.actions.map((action, at) => (
            <li key={at}>
              <Action action={action} options={options} />
            </li>
          ))}
        </ol>
      </Part>
    </dl>
  );
}
