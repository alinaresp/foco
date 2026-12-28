import { expect, test } from "bun:test";
import type { StoredEvent } from "../events/outbox";
import type { AutomationCondition, AutomationRule } from "../schemas/automation";
import { applies, type TaskFacts } from "./evaluate";

const envelope = { type: "task.created", actorClient: "web", payload: {} };
const event = (over: object) => ({ ...envelope, ...over }) as unknown as StoredEvent;
const moved = (fromColumnId: string | null, toColumnId: string, actorClient = "web") =>
  event({ type: "task.moved", actorClient, payload: { fromColumnId, toColumnId } });
const facts: TaskFacts = {
  boardId: "tablero",
  columnId: "revision",
  priority: "high",
  dueDate: null,
  dueTime: null,
  tagIds: new Set(["urgente"]),
  fields: new Map<string, string | number | boolean | null>([
    ["aprobada", null],
    ["cliente", "Ana"],
    ["horas", 3],
  ]),
  categories: new Map([
    ["pendiente", "not_started"],
    ["revision", "active"],
  ]),
};
const rule = (over: Partial<AutomationRule>): AutomationRule => ({
  trigger: { type: "task_created" },
  conditions: [],
  actions: [{ type: "comment", template: "Hola" }],
  ...over,
});

test("cada disparador, solo con lo suyo", () => {
  const created = rule({});
  const any = rule({ trigger: { type: "column_changed", to: null } });
  const toColumn = rule({ trigger: { type: "column_changed", to: { columnId: "revision" } } });
  const toActive = rule({ trigger: { type: "column_changed", to: { category: "active" } } });
  const field = rule({ trigger: { type: "field_changed", fieldId: "cliente" } });
  const which = (happened: StoredEvent) =>
    [created, any, toColumn, toActive, field].map((one) => applies(one, happened, facts));

  expect(which(event({}))).toEqual([true, false, false, false, false]);
  expect(which(moved("pendiente", "revision"))).toEqual([false, true, true, true, false]);
  expect(which(moved("revision", "pendiente"))).toEqual([false, true, false, false, false]);
  const transferred = event({ type: "task.transferred", payload: { columnId: "revision" } });
  expect(which(transferred)).toEqual([false, true, true, true, false]);
  const changed = (fieldId: string) => event({ type: "task.field_changed", payload: { fieldId } });
  expect(which(changed("cliente"))).toEqual([false, false, false, false, true]);
  expect(which(changed("horas"))).toEqual([false, false, false, false, false]);
  // Ordenar dentro de la columna, lo que mueve el sistema al borrar una y cualquier otro evento, no.
  const none = [false, false, false, false, false];
  expect(which(moved("revision", "revision"))).toEqual(none);
  expect(which(moved("pendiente", "revision", "system"))).toEqual(none);
  expect(which(event({ type: "task.updated" }))).toEqual(none);
});

test("se cumplen todas las condiciones, con la tarea como está ahora", () => {
  const holds = (...conditions: AutomationCondition[]) =>
    applies(rule({ conditions }), event({}), facts);
  const yes: AutomationCondition[] = [
    { type: "priority", priority: "high" },
    { type: "column", in: { columnId: "revision" } },
    { type: "column", in: { category: "active" } },
    { type: "board", boardId: "tablero" },
    { type: "tag", tagId: "urgente" },
    { type: "field", fieldId: "cliente", value: "Ana" },
    { type: "field", fieldId: "horas", value: 3 },
    // Sin tocar es sin marcar.
    { type: "field", fieldId: "aprobada", value: false },
  ];
  const no: AutomationCondition[] = [
    { type: "priority", priority: "low" },
    { type: "column", in: { columnId: "pendiente" } },
    { type: "column", in: { category: "done" } },
    { type: "board", boardId: "otro" },
    { type: "tag", tagId: "otro" },
    { type: "field", fieldId: "cliente", value: "Eva" },
    { type: "field", fieldId: "horas", value: "3" },
    { type: "field", fieldId: "aprobada", value: true },
    // Un campo borrado no está sin marcar: no está.
    { type: "field", fieldId: "borrada", value: false },
  ];
  expect(holds(...yes)).toBe(true);
  for (const condition of no) expect(holds(...yes, condition)).toBe(false);
});
