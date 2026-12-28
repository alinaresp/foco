// ¿Toca ejecutar una regla? (TRD D118). Funciones puras: el evento dice qué pasó, y `TaskFacts`, cómo
// está la tarea ahora, que es sobre lo que se deciden las condiciones.
import type { StoredEvent } from "../events/outbox";
import type {
  AutomationCondition,
  AutomationPlace,
  AutomationRule,
  AutomationTrigger,
} from "../schemas/automation";
import type { FieldValue } from "../schemas/field";

export interface TaskFacts {
  boardId: string;
  columnId: string | null;
  priority: string;
  dueDate: string | null;
  dueTime: string | null;
  tagIds: ReadonlySet<string>;
  /** Todos los campos del proyecto de la tarea; `null`, sin valor. */
  fields: ReadonlyMap<string, FieldValue | null>;
  /** La categoría de cada columna de su tablero, y la de aquella a la que llegó con el evento. */
  categories: ReadonlyMap<string, string>;
}

/** Los eventos que pueden disparar alguna. */
const TRIGGERS = new Set<string>([
  "task.created",
  "task.moved",
  "task.transferred",
  "task.field_changed",
] satisfies StoredEvent["type"][]);
/** A una regla por horario o por vencimiento le toca: lo dice el sistema, y solo para ella. */
const isDue = (event: StoredEvent) => event.type === "automation.due";
/** Lo que mueve el sistema es lo de una columna borrada, quizá cientos de tareas: no dispara nada. */
export const triggers = (event: StoredEvent): boolean =>
  isDue(event) || (TRIGGERS.has(event.type) && event.actorClient !== "system");

const isAt = (place: AutomationPlace, columnId: string | null, facts: TaskFacts): boolean =>
  "columnId" in place
    ? place.columnId === columnId
    : columnId !== null && facts.categories.get(columnId) === place.category;

/** La columna a la que llegó la tarea con el evento; `null` si no cambió de columna. */
export function arrivedAt(event: StoredEvent): string | null {
  if (event.type === "task.transferred") return event.payload.columnId;
  if (event.type !== "task.moved") return null;
  const { fromColumnId, toColumnId } = event.payload;
  return fromColumnId === toColumnId ? null : toColumnId;
}

function fires(trigger: AutomationTrigger, event: StoredEvent, facts: TaskFacts): boolean {
  switch (trigger.type) {
    case "task_created":
      return event.type === "task.created";
    case "column_changed": {
      const columnId = arrivedAt(event);
      return columnId !== null && (trigger.to === null || isAt(trigger.to, columnId, facts));
    }
    case "field_changed":
      return event.type === "task.field_changed" && event.payload.fieldId === trigger.fieldId;
    case "due_soon":
    case "schedule": {
      if (event.type !== "automation.due" || event.payload.trigger !== trigger.type) return false;
      // Pudo terminarse entre que le tocó y ahora.
      const category = facts.columnId === null ? undefined : facts.categories.get(facts.columnId);
      if (category === undefined || category === "done" || category === "closed") return false;
      // Y también pudo cambiar la hora de la regla, o la fecha de la tarea.
      const { cron, due } = event.payload;
      return trigger.type === "schedule"
        ? cron === trigger.cron
        : due !== undefined && due.dueDate === facts.dueDate && due.dueTime === facts.dueTime;
    }
  }
}

function holds(condition: AutomationCondition, facts: TaskFacts): boolean {
  switch (condition.type) {
    case "priority":
      return facts.priority === condition.priority;
    case "column":
      return isAt(condition.in, facts.columnId, facts);
    case "board":
      return facts.boardId === condition.boardId;
    case "tag":
      return facts.tagIds.has(condition.tagId);
    case "field":
      return fieldIs(facts.fields.get(condition.fieldId), condition.value);
  }
}
/** Una casilla sin tocar se ve igual que una sin marcar; la de un campo borrado, no es nada. */
const fieldIs = (now: FieldValue | null | undefined, wanted: FieldValue): boolean =>
  now === null ? wanted === false : now === wanted;

export const applies = (rule: AutomationRule, event: StoredEvent, facts: TaskFacts): boolean =>
  triggers(event) &&
  fires(rule.trigger, event, facts) &&
  rule.conditions.every((condition) => holds(condition, facts));
