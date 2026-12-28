// El constructor: abrir una regla y guardarla sin tocar nada la deja igual, y lo que ya no existe no se
// cambia por otra cosa sin que se vea.
import { expect, test } from "bun:test";
import type { AutomationOptions } from "@foco/core";
import { type AutomationRule, automationRule } from "@foco/core/automation-forms";
import { forOtherProject, newRule, toDraft, toRule } from "./draft";

const id = (n: number) => `019b5f00-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [COLUMN, BOARD, TAG, ANA, EVA, OPTION] = [1, 2, 3, 4, 5, 6].map(id) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
const [TEXT, NUMBER, DATE, CHECK, SELECT] = [11, 12, 13, 14, 15].map(id) as [
  string,
  string,
  string,
  string,
  string,
];
const person = (userId: string, handle: string) => ({ userId, handle, name: handle, image: null });
const options: AutomationOptions = {
  boards: [
    {
      boardId: BOARD,
      name: "Obra",
      columns: [{ columnId: COLUMN, name: "Hecho", category: "done" }],
    },
  ],
  fields: [
    { fieldId: TEXT, name: "Cliente", type: "text", options: [] },
    { fieldId: NUMBER, name: "Coste", type: "number", options: [] },
    { fieldId: DATE, name: "Entrega", type: "date", options: [] },
    { fieldId: CHECK, name: "Urge", type: "checkbox", options: [] },
    {
      fieldId: SELECT,
      name: "Fase",
      type: "select",
      options: [{ optionId: OPTION, name: "Idea" }],
    },
  ],
  tags: [{ tagId: TAG, name: "obra" }],
  people: [person(ANA, "ana"), person(EVA, "eva")],
};
const none: AutomationOptions = { boards: [], fields: [], tags: [], people: [] };

const full: AutomationRule = automationRule.parse({
  trigger: { type: "column_changed", to: { category: "done" } },
  conditions: [
    { type: "priority", priority: "none" },
    { type: "column", in: { columnId: COLUMN } },
    { type: "board", boardId: BOARD },
    { type: "tag", tagId: TAG },
    { type: "field", fieldId: TEXT, value: "Eva" },
    { type: "field", fieldId: NUMBER, value: -1234.5 },
    { type: "field", fieldId: DATE, value: "2026-12-01" },
    { type: "field", fieldId: CHECK, value: false },
    { type: "field", fieldId: SELECT, value: OPTION },
  ],
  actions: [
    { type: "move", to: { columnId: COLUMN } },
    { type: "assign", userIds: [ANA, EVA] },
    { type: "add_tag", tagId: TAG },
    { type: "comment", template: "Lista: {{tarea}}" },
    { type: "notify", userIds: [], assignees: true },
  ],
});

test("abrirla y guardarla la deja igual", () => {
  const triggers: AutomationRule["trigger"][] = [
    { type: "task_created" },
    { type: "column_changed", to: null },
    { type: "column_changed", to: { columnId: COLUMN } },
    { type: "column_changed", to: { category: "done" } },
    { type: "field_changed", fieldId: TEXT },
  ];
  for (const trigger of triggers) {
    const rule = { ...full, trigger };
    expect(toRule(toDraft(rule, options), options)).toEqual({ rule });
  }
});

test("lo que ya no existe se queda sin elegir, y no se puede guardar así", () => {
  // La columna borrada no pasa a ser «cualquier columna».
  const gone = { ...full, trigger: { type: "column_changed" as const, to: { columnId: COLUMN } } };
  expect(toRule(toDraft(gone, none), none)).toEqual({ unfinished: "trigger" });
  const alone = (part: Partial<AutomationRule>) => ({
    trigger: { type: "task_created" as const },
    conditions: [],
    actions: [full.actions[3]!],
    ...part,
  });
  for (const condition of full.conditions.slice(1)) {
    const rule = alone({ conditions: [condition] });
    expect(toRule(toDraft(rule, none), none)).toEqual({ unfinished: "condition-0" });
  }
  for (const action of full.actions.slice(0, 3)) {
    const rule = alone({ actions: [action] });
    expect(toRule(toDraft(rule, none), none)).toEqual({ unfinished: "action-0" });
  }
});

test("si alguien de los elegidos ya no puede verlo, hay que quitarlo antes de guardar", () => {
  const left = { ...options, people: options.people.slice(0, 1) };
  for (const type of ["assign", "notify"] as const) {
    const action = { type, userIds: [ANA, EVA], ...(type === "notify" ? { assignees: true } : {}) };
    const rule = automationRule.parse({ ...full, conditions: [], actions: [action] });
    const draft = toDraft(rule, left);
    expect(toRule(draft, left)).toEqual({ unfinished: "action-0" });
    draft.actions[0]!.userIds = [ANA];
    expect(toRule(draft, left)).toMatchObject({ rule: { actions: [{ userIds: [ANA] }] } });
  }
});

test("no deja mover a una columna de un tablero en el que la tarea no puede estar", () => {
  const [OTHER, THERE] = [id(21), id(22)];
  const two: AutomationOptions = {
    ...options,
    boards: [
      ...options.boards,
      {
        boardId: OTHER,
        name: "Taller",
        columns: [{ columnId: THERE, name: "Hecho", category: "done" }],
      },
    ],
  };
  const rule = (conditions: unknown[], to: unknown) =>
    toDraft(
      automationRule.parse({
        trigger: { type: "column_changed", to: { columnId: COLUMN } },
        conditions,
        actions: [{ type: "move", to }],
      }),
      two,
    );
  const elsewhere = { unfinished: "action-0", elsewhere: true };
  const here = { type: "board", boardId: BOARD };
  expect(toRule(rule([here], { columnId: THERE }), two)).toEqual(elsewhere as never);
  const inColumn = { type: "column", in: { columnId: COLUMN } };
  expect(toRule(rule([inColumn], { columnId: THERE }), two)).toEqual(elsewhere as never);
  for (const [conditions, to] of [
    [[here], { columnId: COLUMN }],
    [[here], { category: "done" }],
    [[], { columnId: THERE }],
  ] as const) {
    expect(toRule(rule([...conditions], to), two)).toHaveProperty("rule");
  }
});

test("lo que se borra con el constructor abierto señala su parte", () => {
  const draft = toDraft({ ...full, conditions: [full.conditions[8]!] }, options);
  const fields = options.fields.map((field) => ({
    ...field,
    options: field.options.map((one) => ({ ...one, optionId: id(30) })),
  }));
  expect(toRule(draft, { ...options, fields })).toEqual({ unfinished: "condition-0" });
  expect(toRule(draft, { ...options, tags: [] })).toEqual({ unfinished: "action-2" });
});

test("una nueva pide lo que falta", () => {
  expect(toRule(newRule(), none)).toEqual({ unfinished: "action-0" });
  const draft = newRule();
  draft.actions[0] = { ...draft.actions[0]!, type: "comment", template: "   " };
  expect(toRule(draft, none)).toEqual({ unfinished: "action-0" });
});

test("al cambiar de proyecto se quita lo del anterior y se queda lo demás", () => {
  const { trigger, conditions, actions } = forOtherProject(toDraft(full, options));
  expect(trigger.place).toBe("category:done");
  const [priority, column, board, tag, field] = conditions;
  expect([priority!.priority, tag!.tagId]).toEqual(["none", TAG]);
  expect([column!.place, board!.boardId, field!.fieldId, field!.value]).toEqual(["", "", "", ""]);
  const [move, assign, , comment, notify] = actions;
  expect([move!.place, assign!.userIds, notify!.assignees]).toEqual(["", [], true]);
  expect(comment!.template).toBe("Lista: {{tarea}}");
});

test("por horario: ida y vuelta, y sin hora o sin días está sin terminar", () => {
  const actions = [{ type: "notify", userIds: [ANA], assignees: false }];
  for (const cron of ["0 9 * * *", "30 17 * * 1,5,0", "5 0 31 * *", "0 8 L * *"]) {
    const rule = automationRule.parse({
      trigger: { type: "schedule", cron },
      conditions: [],
      actions,
    });
    expect(toRule(toDraft(rule, options), options)).toEqual({ rule });
  }
  const due = automationRule.parse({ trigger: { type: "due_soon" }, conditions: [], actions });
  const draft = toDraft(due, options);
  expect(toRule(draft, options)).toEqual({ rule: due });
  for (const over of [{ time: "" }, { every: "week" as const }]) {
    const trigger = { ...draft.trigger, type: "schedule" as const, ...over };
    expect(toRule({ ...draft, trigger }, options)).toEqual({ unfinished: "trigger" });
  }
});
