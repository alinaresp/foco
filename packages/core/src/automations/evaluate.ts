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
  tagIds: ReadonlySet<string>;
  /** Solo los campos del proyecto de la tarea que tienen valor. */
  fields: ReadonlyMap<string, FieldValue>;
  /** La categoría de cada columna de su tablero. */
  categories: ReadonlyMap<string, string>;
}

/** Los eventos que pueden disparar alguna. */
const TRIGGERS = new Set<string>([
  "task.created",
  "task.moved",
  "task.transferred",
  "task.field_changed",
] satisfies StoredEvent["type"][]);
/** Lo que mueve el sistema es lo de una columna borrada, quizá cientos de tareas: no dispara nada. */
export const triggers = (event: StoredEvent): boolean =>
  TRIGGERS.has(event.type) && event.actorClient !== "system";

const isAt = (place: AutomationPlace, columnId: string | null, facts: TaskFacts): boolean =>
  "columnId" in place
    ? place.columnId === columnId
    : columnId !== null && facts.categories.get(columnId) === place.category;

/** La columna a la que llegó la tarea con el evento; `null` si no cambió de columna. */
function arrivedAt(event: StoredEvent): string | null {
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
      // Una casilla sin tocar se ve igual que una sin marcar.
      return (
        (facts.fields.get(condition.fieldId) ?? emptyLike(condition.value)) === condition.value
      );
  }
}
const emptyLike = (value: FieldValue): false | null => (typeof value === "boolean" ? false : null);

export const applies = (rule: AutomationRule, event: StoredEvent, facts: TaskFacts): boolean =>
  triggers(event) &&
  fires(rule.trigger, event, facts) &&
  rule.conditions.every((condition) => holds(condition, facts));
