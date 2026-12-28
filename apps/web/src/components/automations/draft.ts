// La regla mientras se escribe: cada control guarda un texto, y vacío es «sin elegir». Al abrir una
// guardada, lo que ya no existe se queda sin elegir, para que no se guarde otra cosa sin que se vea.
import type { AutomationOptions, FieldDef } from "@foco/core";
import {
  type AutomationAction,
  automationAction,
  type AutomationCondition,
  automationCondition,
  type AutomationPlace,
  type AutomationRule,
  type AutomationTrigger,
  automationTrigger,
  CRON_LAST_DAY,
  CRON_WEEKDAYS,
  cronText,
  type CronWeekday,
  parseCron,
} from "@foco/core/automation-forms";
import { parseNumber, typedNumber } from "../fields/format";

export const TRIGGERS = [
  "task_created",
  "column_changed",
  "field_changed",
  "due_soon",
  "schedule",
] as const;
/** Cada cuánto, por horario. */
export const EVERY = ["day", "week", "month"] as const;
export const CONDITIONS = ["priority", "column", "board", "tag", "field"] as const;
export const ACTIONS = ["move", "assign", "add_tag", "comment", "notify"] as const;
export const CATEGORIES = ["not_started", "active", "done", "closed"] as const;
/** A cualquier columna: es una elección, no lo mismo que no haber elegido. */
export const ANYWHERE = "any";

export interface TriggerDraft {
  type: (typeof TRIGGERS)[number];
  /** Una columna, `category:<categoría>` o `ANYWHERE`. */
  place: string;
  fieldId: string;
  every: (typeof EVERY)[number];
  weekdays: readonly CronWeekday[];
  /** De 1 a 31, o `CRON_LAST_DAY`. */
  monthDay: string;
  /** `HH:MM`. */
  time: string;
}
export interface ConditionDraft {
  id: number;
  type: (typeof CONDITIONS)[number];
  priority: string;
  place: string;
  boardId: string;
  tagId: string;
  fieldId: string;
  value: string;
}
export interface ActionDraft {
  id: number;
  type: (typeof ACTIONS)[number];
  place: string;
  tagId: string;
  userIds: string[];
  assignees: boolean;
  template: string;
}
export interface RuleDraft {
  trigger: TriggerDraft;
  conditions: ConditionDraft[];
  actions: ActionDraft[];
}

export const newTrigger = (): TriggerDraft => ({
  type: "task_created",
  place: ANYWHERE,
  fieldId: "",
  every: "day",
  weekdays: [],
  monthDay: "1",
  time: "09:00",
});
export const newCondition = (id: number): ConditionDraft => ({
  id,
  type: "priority",
  priority: "",
  place: "",
  boardId: "",
  tagId: "",
  fieldId: "",
  value: "",
});
export const newAction = (id: number): ActionDraft => ({
  id,
  type: "move",
  place: "",
  tagId: "",
  userIds: [],
  assignees: false,
  template: "",
});
export const newRule = (): RuleDraft => ({
  trigger: newTrigger(),
  conditions: [],
  actions: [newAction(0)],
});

const CATEGORY = "category:";
export const categoryPlace = (category: (typeof CATEGORIES)[number]) => `${CATEGORY}${category}`;

const placeText = (place: AutomationPlace): string =>
  "columnId" in place ? place.columnId : categoryPlace(place.category);
const placeOf = (text: string): unknown =>
  text.startsWith(CATEGORY) ? { category: text.slice(CATEGORY.length) } : { columnId: text };

/** Con su nombre en `task.repeat.weekday`. */
export const WEEKDAY_NAME = {
  1: "MO",
  2: "TU",
  3: "WE",
  4: "TH",
  5: "FR",
  6: "SA",
  0: "SU",
} as const satisfies Record<CronWeekday, string>;
export const clock = (hour: number, minute: number) =>
  [hour, minute].map((part) => String(part).padStart(2, "0")).join(":");

/** Vacío si falta la hora o qué días. */
function cronOf({ every, weekdays, monthDay, time }: TriggerDraft): string {
  const at = /^(\d{2}):(\d{2})/.exec(time);
  if (at === null || (every === "week" && weekdays.length === 0)) return "";
  const day = monthDay === CRON_LAST_DAY ? CRON_LAST_DAY : Number(monthDay);
  return cronText({
    hour: Number(at[1]),
    minute: Number(at[2]),
    weekdays: every === "week" ? CRON_WEEKDAYS.filter((one) => weekdays.includes(one)) : [],
    monthDay: every === "month" ? day : null,
  });
}

export function toDraft(rule: AutomationRule, options: AutomationOptions): RuleDraft {
  const columnIds = new Set(
    options.boards.flatMap((board) => board.columns.map(({ columnId }) => columnId)),
  );
  const known = (ids: readonly string[], id: string) => (ids.includes(id) ? id : "");
  const place = (at: AutomationPlace) =>
    "columnId" in at && !columnIds.has(at.columnId) ? "" : placeText(at);
  const fieldIds = options.fields.map(({ fieldId }) => fieldId);
  const tagIds = options.tags.map(({ tagId }) => tagId);

  const trigger = newTrigger();
  trigger.type = rule.trigger.type;
  if (rule.trigger.type === "column_changed") {
    trigger.place = rule.trigger.to === null ? ANYWHERE : place(rule.trigger.to);
  }
  if (rule.trigger.type === "field_changed") {
    trigger.fieldId = known(fieldIds, rule.trigger.fieldId);
  }

  const schedule = rule.trigger.type === "schedule" ? parseCron(rule.trigger.cron) : null;
  if (schedule !== null) {
    const { hour, minute, weekdays, monthDay } = schedule;
    trigger.time = clock(hour, minute);
    trigger.weekdays = weekdays;
    trigger.every = weekdays.length > 0 ? "week" : monthDay === null ? "day" : "month";
    if (monthDay !== null) trigger.monthDay = String(monthDay);
  }

  const conditions = rule.conditions.map((condition, id): ConditionDraft => {
    const draft = { ...newCondition(id), type: condition.type };
    switch (condition.type) {
      case "priority":
        return { ...draft, priority: condition.priority };
      case "column":
        return { ...draft, place: place(condition.in) };
      case "board":
        return {
          ...draft,
          boardId: known(
            options.boards.map(({ boardId }) => boardId),
            condition.boardId,
          ),
        };
      case "tag":
        return { ...draft, tagId: known(tagIds, condition.tagId) };
      case "field": {
        const field = options.fields.find((one) => one.fieldId === condition.fieldId);
        if (field === undefined) return draft;
        const { value } = condition;
        const gone =
          field.type === "select" && !field.options.some(({ optionId }) => optionId === value);
        const text = typeof value === "number" ? typedNumber(value) : String(value);
        return { ...draft, fieldId: field.fieldId, value: gone ? "" : text };
      }
    }
  });

  const actions = rule.actions.map((action, id): ActionDraft => {
    const draft = { ...newAction(id), type: action.type };
    switch (action.type) {
      case "move":
        return { ...draft, place: place(action.to) };
      case "add_tag":
        return { ...draft, tagId: known(tagIds, action.tagId) };
      case "comment":
        return { ...draft, template: action.template };
      case "assign":
        return { ...draft, userIds: [...action.userIds] };
      case "notify":
        return {
          ...draft,
          userIds: [...action.userIds],
          assignees: action.assignees,
        };
    }
  });
  return { trigger, conditions, actions };
}

/** El valor de un campo tal como se guarda; `undefined` si no vale. */
function valueOf(field: FieldDef | undefined, text: string): unknown {
  if (field === undefined || text.trim() === "") return undefined;
  if (field.type === "checkbox") return text === "true";
  if (field.type === "number") return parseNumber(text) ?? undefined;
  return text;
}

/** Lo elegido, vacío si ha dejado de existir desde entonces: el control ya no lo enseña. */
function present(options: AutomationOptions) {
  const one = (ids: readonly string[]) => (id: string) => (ids.includes(id) ? id : "");
  const column = one(options.boards.flatMap((b) => b.columns.map(({ columnId }) => columnId)));
  return {
    place: (at: string) => (at === ANYWHERE || at.startsWith(CATEGORY) ? at : column(at)),
    board: one(options.boards.map(({ boardId }) => boardId)),
    tag: one(options.tags.map(({ tagId }) => tagId)),
    field: one(options.fields.map(({ fieldId }) => fieldId)),
    option: ({ options: all }: FieldDef) => one(all.map(({ optionId }) => optionId)),
  };
}

function triggerOf(draft: TriggerDraft, options: AutomationOptions): AutomationTrigger | undefined {
  const { type } = draft;
  const place = present(options).place(draft.place);
  const fieldId = present(options).field(draft.fieldId);
  const written = {
    task_created: { type },
    column_changed: { type, to: place === ANYWHERE ? null : placeOf(place) },
    field_changed: { type, fieldId },
    due_soon: { type },
    schedule: { type, cron: cronOf(draft) },
  }[type];
  return automationTrigger.safeParse(written).data;
}

function conditionOf(
  draft: ConditionDraft,
  options: AutomationOptions,
): AutomationCondition | undefined {
  const { type, priority } = draft;
  const now = present(options);
  const place = now.place(draft.place);
  const boardId = now.board(draft.boardId);
  const tagId = now.tag(draft.tagId);
  const fieldId = now.field(draft.fieldId);
  const field = options.fields.find((one) => one.fieldId === fieldId);
  const value = field?.type === "select" ? now.option(field)(draft.value) : draft.value;
  const written = {
    priority: { type, priority },
    column: { type, in: placeOf(place) },
    board: { type, boardId },
    tag: { type, tagId },
    field: { type, fieldId, value: valueOf(field, value) },
  }[type];
  return automationCondition.safeParse(written).data;
}

function actionOf(draft: ActionDraft, options: AutomationOptions): AutomationAction | undefined {
  const { type, userIds, assignees, template } = draft;
  const place = present(options).place(draft.place);
  const tagId = present(options).tag(draft.tagId);
  // Quien ya no puede ver el proyecto se quita a la vista, no sin decirlo.
  const gone = userIds.some((userId) => !options.people.some((person) => person.userId === userId));
  if ((type === "assign" || type === "notify") && gone) return undefined;
  const written = {
    move: { type, to: placeOf(place) },
    assign: { type, userIds },
    add_tag: { type, tagId },
    comment: { type, template },
    notify: { type, userIds, assignees },
  }[type];
  return automationAction.safeParse(written).data;
}

/** Qué parte está sin terminar. */
export type Unfinished = "trigger" | `condition-${number}` | `action-${number}`;

/** Los tableros en los que la tarea puede estar según las condiciones; `null`, en cualquiera. */
function boardsIn(
  conditions: readonly AutomationCondition[],
  { boards }: AutomationOptions,
): Set<string> | null {
  let left: Set<string> | null = null;
  for (const condition of conditions) {
    let only: string | undefined;
    if (condition.type === "board") only = condition.boardId;
    if (condition.type === "column" && "columnId" in condition.in) {
      only = boardOf(boards, condition.in.columnId);
    }
    if (only === undefined) continue;
    left = new Set(left === null || left.has(only) ? [only] : []);
  }
  return left;
}
const boardOf = (boards: AutomationOptions["boards"], id: string) =>
  boards.find((one) => one.columns.some(({ columnId }) => columnId === id))?.boardId;

/** La regla, o la primera parte que falta por completar; `elsewhere`, si mueve a una columna de un tablero en el
 * que la tarea no puede estar: mover no cambia de tablero. */
export function toRule(
  draft: RuleDraft,
  options: AutomationOptions,
): { rule: AutomationRule } | { unfinished: Unfinished; elsewhere?: true } {
  const trigger = triggerOf(draft.trigger, options);
  if (trigger === undefined) return { unfinished: "trigger" };
  const conditions: AutomationCondition[] = [];
  for (const one of draft.conditions) {
    const condition = conditionOf(one, options);
    if (condition === undefined) return { unfinished: `condition-${one.id}` };
    conditions.push(condition);
  }
  // Llegar a una columna también dice el tablero, pero pudo cambiar después: solo cuentan las condiciones.
  const inside = boardsIn(conditions, options);
  const actions: AutomationAction[] = [];
  for (const one of draft.actions) {
    const action = actionOf(one, options);
    if (action === undefined) return { unfinished: `action-${one.id}` };
    if (action.type === "move" && "columnId" in action.to && inside !== null) {
      const board = boardOf(options.boards, action.to.columnId);
      if (board === undefined || !inside.has(board)) {
        return { unfinished: `action-${one.id}`, elsewhere: true };
      }
    }
    actions.push(action);
  }
  return { rule: { trigger, conditions, actions } };
}

/** Al elegir otro proyecto: se queda lo que vale en cualquiera, y lo de aquel, sin elegir. */
export function forOtherProject(draft: RuleDraft): RuleDraft {
  const place = (at: string) => (at === ANYWHERE || at.startsWith(CATEGORY) ? at : "");
  return {
    trigger: { ...draft.trigger, place: place(draft.trigger.place), fieldId: "" },
    conditions: draft.conditions.map((one) => ({
      ...one,
      place: place(one.place),
      boardId: "",
      fieldId: "",
      value: "",
    })),
    actions: draft.actions.map((one) => ({ ...one, place: place(one.place), userIds: [] })),
  };
}
