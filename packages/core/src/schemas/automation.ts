// Reglas de automatización (PRD §13, TRD D118): qué puede decir una. El vocabulario es cerrado: lo que
// no está aquí no se puede guardar ni ejecutar, y no hay ninguna acción que elimine nada
// (automations.cannot-purge). Sin dependencias del servidor: lo usan el núcleo, la API y el constructor.
import { z } from "zod";
import { columnCategory, taskPriority } from "../work/values";
import { FIELD_NUMBER_MAX, FIELD_TEXT_MAX } from "./field";
import { parseCron } from "./schedule";
import { visibleName } from "./structure";
import { markdownText, visible } from "./task";

export * from "./schedule";

export const AUTOMATION_NAME_MAX = 80;
export const AUTOMATIONS_PER_PROJECT = 50;
export const CONDITIONS_PER_RULE = 10;
export const ACTIONS_PER_RULE = 10;
export const PEOPLE_PER_ACTION = 20;
/** Reglas seguidas que puede encadenar un cambio, disparándose unas a otras. */
export const CHAIN_DEPTH_MAX = 5;
/** Y ejecuciones en total: con muchas reglas que se disparan entre sí, la profundidad sola no basta. */
export const CHAIN_RUNS_MAX = 100;
/** Tareas sobre las que actúa una regla cada vez que le toca por horario (PRD DP-30). */
export const TASKS_PER_FIRING = 100;
/** Ejecuciones de una regla que se dan cada vez. */
export const RUNS_PER_PAGE = 20;
/** Con sus variables sustituidas y escapadas, un comentario de una regla cabe siempre en
 * `COMMENT_MAX`: la más larga es un título de 200 caracteres, el doble si hay que escaparlos todos. */
export const TEMPLATE_MAX = 1000;
export const TEMPLATE_VARIABLES_MAX = 10;

/** Lo que se puede escribir entre `{{` y `}}` en un comentario; cualquier otra cosa es texto. */
export const TEMPLATE_VARIABLES = ["tarea", "clave", "columna", "proyecto"] as const;
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];
export const templateVariable = () => /\{\{ ?(tarea|clave|columna|proyecto) ?\}\}/g;

const uuid = z.uuid().toLowerCase();
const people = z
  .array(uuid)
  .max(PEOPLE_PER_ACTION)
  .refine((ids) => new Set(ids).size === ids.length, { message: "repetido" });

/** Una columna concreta, de un tablero, o las de una categoría, en cualquiera. */
const place = z.union([
  z.strictObject({ columnId: uuid }),
  z.strictObject({ category: columnCategory }),
]);

export const automationTrigger = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("task_created") }),
  /** `to`, a cuál; `null`, a cualquiera. */
  z.strictObject({ type: z.literal("column_changed"), to: place.nullable() }),
  z.strictObject({ type: z.literal("field_changed"), fieldId: uuid }),
  /** Una tarea abierta está a punto de vencer. */
  z.strictObject({ type: z.literal("due_soon") }),
  /** A esa hora, en la zona de quien la creó, sobre las tareas abiertas que cumplan las condiciones. */
  z.strictObject({
    type: z.literal("schedule"),
    cron: z.string().refine((text) => parseCron(text) !== null, { message: "horario no admitido" }),
  }),
]);

export const automationCondition = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("priority"), priority: taskPriority }),
  z.strictObject({ type: z.literal("column"), in: place }),
  z.strictObject({ type: z.literal("board"), boardId: uuid }),
  z.strictObject({ type: z.literal("tag"), tagId: uuid }),
  /** El valor lo comprueba además su campo al guardar la regla. */
  z.strictObject({
    type: z.literal("field"),
    fieldId: uuid,
    value: z.union([
      z.string().max(FIELD_TEXT_MAX * 64),
      z.number().min(-FIELD_NUMBER_MAX).max(FIELD_NUMBER_MAX),
      z.boolean(),
    ]),
  }),
]);

export const automationTemplate = markdownText(TEMPLATE_MAX)
  .refine(visible, { message: "vacío" })
  .refine((value) => [...value.matchAll(templateVariable())].length <= TEMPLATE_VARIABLES_MAX, {
    message: `hasta ${TEMPLATE_VARIABLES_MAX} variables`,
  });

export const automationAction = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("move"), to: place }),
  z.strictObject({ type: z.literal("assign"), userIds: people.min(1) }),
  z.strictObject({ type: z.literal("add_tag"), tagId: uuid }),
  z.strictObject({ type: z.literal("comment"), template: automationTemplate }),
  /** `assignees`, también a quien la tenga asignada en ese momento. */
  z
    .strictObject({ type: z.literal("notify"), userIds: people, assignees: z.boolean() })
    .refine((action) => action.assignees || action.userIds.length > 0, { message: "a nadie" }),
]);

export const automationName = visibleName(AUTOMATION_NAME_MAX);

/** «Cuando» el disparador, «si» se cumplen todas las condiciones, «hacer» las acciones, en orden. */
export const automationRule = z.strictObject({
  trigger: automationTrigger,
  conditions: z.array(automationCondition).max(CONDITIONS_PER_RULE),
  actions: z.array(automationAction).min(1).max(ACTIONS_PER_RULE),
});

export type AutomationPlace = z.infer<typeof place>;
export type AutomationTrigger = z.infer<typeof automationTrigger>;
export type AutomationCondition = z.infer<typeof automationCondition>;
export type AutomationAction = z.infer<typeof automationAction>;
export type AutomationRule = z.infer<typeof automationRule>;
