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
} from "@foco/core/automation-forms";
import { parseNumber, typedNumber } from "../fields/format";

export const TRIGGERS = ["task_created", "column_changed", "field_changed"] as const;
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

function triggerOf({ type, place, fieldId }: TriggerDraft): AutomationTrigger | undefined {
  const written =
    type === "task_created"
      ? { type }
      : type === "field_changed"
        ? { type, fieldId }
        : { type, to: place === ANYWHERE ? null : placeOf(place) };
  return automationTrigger.safeParse(written).data;
}

function conditionOf(
  draft: ConditionDraft,
  fields: readonly FieldDef[],
): AutomationCondition | undefined {
  const { type, priority, place, boardId, tagId, fieldId, value } = draft;
  const field = fields.find((one) => one.fieldId === fieldId);
  const written = {
    priority: { type, priority },
    column: { type, in: placeOf(place) },
    board: { type, boardId },
    tag: { type, tagId },
    field: { type, fieldId, value: valueOf(field, value) },
  }[type];
  return automationCondition.safeParse(written).data;
}

function actionOf(
  draft: ActionDraft,
  people: AutomationOptions["people"],
): AutomationAction | undefined {
  const { type, place, tagId, userIds, assignees, template } = draft;
  // Quien ya no puede ver el proyecto se quita a la vista, no sin decirlo.
  const gone = userIds.some((userId) => !people.some((person) => person.userId === userId));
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

/** La regla, o la primera parte que falta por completar. */
export function toRule(
  draft: RuleDraft,
  { fields, people }: Pick<AutomationOptions, "fields" | "people">,
): { rule: AutomationRule } | { unfinished: Unfinished } {
  const trigger = triggerOf(draft.trigger);
  if (trigger === undefined) return { unfinished: "trigger" };
  const conditions: AutomationCondition[] = [];
  for (const one of draft.conditions) {
    const condition = conditionOf(one, fields);
    if (condition === undefined) return { unfinished: `condition-${one.id}` };
    conditions.push(condition);
  }
  const actions: AutomationAction[] = [];
  for (const one of draft.actions) {
    const action = actionOf(one, people);
    if (action === undefined) return { unfinished: `action-${one.id}` };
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
