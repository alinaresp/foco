// Filtros y orden de la vista de lista (PRD §7.5), que la web lleva en la URL y valida con este
// mismo esquema: sin dependencias de la base, para que lo importe cualquier cliente.
import { z } from "zod";
import { columnCategory, TASK_PRIORITIES, taskPriority } from "../work/values";

/** Grupos de fecha de vencimiento, en el orden en que se muestran (DP-19). */
export const DUE_GROUPS = ["overdue", "today", "week", "later", "none"] as const;
export type DueGroup = (typeof DUE_GROUPS)[number];
/** El de una tarea ya leída: `past` es la fecha pasada de algo terminado, que no está vencido. */
export type TaskDueGroup = DueGroup | "past";

/** Tareas por grupo y página en Mis tareas. */
export const GROUP_LIMIT = 200;
/** Tareas por página de la vista de papelera. */
export const TRASH_LIMIT = 50;

/** Más que esto no se pinta de una vez: la respuesta lo dice con `truncated` y, en cada columna,
 * cuántas faltan (`hidden`). */
export const LIST_LIMIT = 1000;

/** Campos personalizados que la lista enseña a la vez como columnas. */
export const FIELD_COLUMNS_MAX = 3;

export const TASK_SORTS = ["position", "due", "priority", "created", "title"] as const;

/** Postgres no admite el año 0. */
const day = z.iso.date().refine((text) => !text.startsWith("0000"));

export const taskListQuery = z.strictObject({
  assigneeIds: z.array(z.uuid()).max(50).optional(),
  tagIds: z.array(z.uuid()).max(50).optional(),
  priorities: z.array(taskPriority).max(TASK_PRIORITIES.length).optional(),
  categories: z.array(columnCategory).max(4).optional(),
  columnIds: z.array(z.uuid()).max(50).optional(),
  due: z.array(z.enum(DUE_GROUPS)).max(DUE_GROUPS.length).optional(),
  /** Que venzan entre estos dos días, incluidos: lo que se ve de un calendario. */
  dueFrom: day.optional(),
  dueTo: day.optional(),
  /** Con fecha de inicio o de vencimiento: lo que cabe en un gantt. Sin `sort`, por donde empieza cada
   * una. */
  dated: z.boolean().optional(),
  /** Traer también quién bloquea a quién entre las tareas devueltas. No filtra. */
  includeLinks: z.boolean().optional(),
  /** La vista de tablero no las quiere (son parte de su padre); la lista puede mostrarlas. */
  includeSubtasks: z.boolean().optional(),
  /** De qué campos personalizados del proyecto traer el valor de cada tarea. No filtra. */
  fieldIds: z.array(z.uuid()).max(FIELD_COLUMNS_MAX).optional(),
  sort: z.enum(TASK_SORTS).optional(),
  direction: z.enum(["asc", "desc"]).optional(),
});
export type TaskListQuery = z.input<typeof taskListQuery>;
