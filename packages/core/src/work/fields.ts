// Campos personalizados (PRD §8.1, D115): los de un proyecto, y los valores de una tarea. Definirlos es
// `structure.manage` (owner y admin, nunca con un token), en un proyecto sin archivar y con él en
// `FOR NO KEY UPDATE`: los cambios de campos de un proyecto van de uno en uno y esperan a quien escribe
// en una de sus tareas, que lo tiene en `FOR SHARE`. Así nadie guarda una opción que se está quitando.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { type Actor, authorize } from "../auth/can";
import { loadReadAccess } from "../auth/read-access";
import type { Tx } from "../db/client";
import { uniqueViolation } from "../db/pg-errors";
import { customFieldDefs, customFieldValues } from "../db/schema/fields";
import { projects } from "../db/schema/work";
import { Conflict, Invalid, NotFound } from "../errors";
import {
  fieldName,
  type FieldOption,
  type FieldType,
  type FieldValue,
  OPTIONS_PER_FIELD,
} from "../schemas/field";
import { uuidOrNull } from "../schemas/id";
import { requireReadCommitted, resolveProject, type ResolvedProject } from "./resolve";

export interface FieldDef {
  fieldId: string;
  name: string;
  type: FieldType;
  /** Las de una lista; vacías en los demás. */
  options: FieldOption[];
}
export interface TaskField extends FieldDef {
  /** `null`, sin valor. */
  value: FieldValue | null;
}
/** De un proyecto en el que estuvo la tarea: se conserva y ya no se puede cambiar. */
export interface PreviousField extends TaskField {
  value: FieldValue;
  projectName: string;
  /** Dos proyectos pueden llamarse igual. */
  projectSlug: string;
}

const defFields = {
  fieldId: customFieldDefs.id,
  name: customFieldDefs.name,
  type: customFieldDefs.type,
  options: customFieldDefs.options,
};
/** El valor tal cual, sin que Drizzle interprete de nuevo un texto. */
export const storedValue = sql<FieldValue>`${customFieldValues.value}`;

/** El proyecto, bloqueado para cambiar sus campos y con el permiso comprobado. */
export async function manageFieldsOf(
  tx: Tx,
  actor: Actor,
  projectId: string,
): Promise<ResolvedProject> {
  const project = await resolveProject(tx, projectId, "no key update");
  await authorize(tx, actor, "structure.manage", project);
  if (project.archived) throw new Conflict("project_archived");
  await requireReadCommitted(tx);
  return project;
}

/** El campo, con su proyecto bloqueado; el de un proyecto que el actor no ve no existe. */
export async function manageField(
  tx: Tx,
  actor: Actor,
  fieldId: string,
): Promise<{ project: ResolvedProject; field: FieldDef }> {
  const id = uuidOrNull(fieldId);
  if (id === null) throw new NotFound("field");
  const [found] = await tx
    .select({ projectId: customFieldDefs.projectId })
    .from(customFieldDefs)
    .where(eq(customFieldDefs.id, id));
  if (found === undefined) throw new NotFound("field");
  const project = await manageFieldsOf(tx, actor, found.projectId);
  // Pudo borrarse mientras se esperaba el turno.
  const [field] = await tx
    .select(defFields)
    .from(customFieldDefs)
    .where(eq(customFieldDefs.id, id));
  if (field === undefined) throw new NotFound("field");
  return { project, field };
}

/** Los de un proyecto, en el orden en que se crearon. */
export const fieldsOf = (tx: Tx, projectId: string): Promise<FieldDef[]> =>
  tx
    .select(defFields)
    .from(customFieldDefs)
    .where(eq(customFieldDefs.projectId, projectId))
    .orderBy(asc(customFieldDefs.id));

/** Nombres de opciones ya limpios; dos iguales, sin distinguir mayúsculas, no se distinguirían. */
export function optionNames(names: readonly string[], problem: string): string[] {
  return names.map((name) => {
    const parsed = fieldName.safeParse(name);
    if (!parsed.success) throw new Invalid(problem, ["options"]);
    return parsed.data;
  });
}

/** Ids para las opciones nuevas, como los de cualquier fila (ESTANDARES §2). */
export async function newOptions(tx: Tx, names: readonly string[]): Promise<FieldOption[]> {
  if (names.length === 0) return [];
  const { rows } = (await tx.execute(
    sql`SELECT uuidv7() AS id FROM generate_series(1, ${names.length}::int)`,
  )) as unknown as { rows: { id: string }[] };
  return names.map((name, i) => ({ optionId: rows[i]!.id, name }));
}

/** Una lista tiene entre 1 y 50 opciones, todas distintas. */
export function checkOptions(options: readonly FieldOption[]): void {
  if (options.length === 0) throw new Invalid("options_required", ["options"]);
  if (options.length > OPTIONS_PER_FIELD) throw new Conflict("options_limit");
  const names = new Set(options.map(({ name }) => name.toLowerCase()));
  if (names.size !== options.length) throw new Conflict("option_exists");
}

export async function withUniqueFieldName<T>(tx: Tx, write: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await tx.transaction(write);
  } catch (error) {
    if (uniqueViolation(error) === "custom_field_defs_project_name_unique") {
      throw new Conflict("field_exists");
    }
    throw error;
  }
}

/** Los valores de varias tareas en algunos campos de un proyecto; uno de otro proyecto no cuenta. */
export async function fieldValuesOf(
  tx: Tx,
  projectId: string,
  taskIds: readonly string[],
  fieldIds: readonly string[],
): Promise<Record<string, Record<string, FieldValue>>> {
  const values: Record<string, Record<string, FieldValue>> = {};
  if (taskIds.length === 0 || fieldIds.length === 0) return values;
  for (const { taskId, fieldId, value } of await tx
    .select({
      taskId: customFieldValues.taskId,
      fieldId: customFieldValues.fieldId,
      value: storedValue,
    })
    .from(customFieldValues)
    .innerJoin(customFieldDefs, eq(customFieldDefs.id, customFieldValues.fieldId))
    .where(
      and(
        eq(customFieldDefs.projectId, projectId),
        inArray(customFieldValues.fieldId, [...fieldIds]),
        inArray(customFieldValues.taskId, [...taskIds]),
      ),
    )) {
    (values[taskId] ??= {})[fieldId] = value;
  }
  return values;
}

/** Los campos de una tarea: los de su proyecto, con o sin valor, y los que conserva de otros por los
 * que pasó, solo de los que el actor puede leer. Quien llama ya ha autorizado leer la tarea. */
export async function taskFieldsOf(
  tx: Tx,
  actor: Actor,
  task: { taskId: string; projectId: string; workspaceId: string },
): Promise<{ fields: TaskField[]; previousFields: PreviousField[] }> {
  const defs = await fieldsOf(tx, task.projectId);
  const stored = await tx
    .select({
      ...defFields,
      value: storedValue,
      projectId: projects.id,
      projectName: projects.name,
      projectSlug: projects.slug,
    })
    .from(customFieldValues)
    .innerJoin(customFieldDefs, eq(customFieldDefs.id, customFieldValues.fieldId))
    .innerJoin(projects, eq(projects.id, customFieldDefs.projectId))
    .where(eq(customFieldValues.taskId, task.taskId))
    .orderBy(asc(projects.name), asc(projects.id), asc(customFieldDefs.id));
  const values = new Map(stored.map(({ fieldId, value }) => [fieldId, value]));
  const elsewhere = stored.filter(({ projectId }) => projectId !== task.projectId);
  // El sistema lee todo; una cuenta, lo que decide `can()`, mirado de una vez.
  const access =
    elsewhere.length === 0 || actor.via === "system"
      ? null
      : { userId: actor.userId, ...(await loadReadAccess(tx, [actor.userId], [task.workspaceId])) };
  const readable = (projectId: string) =>
    access === null ||
    access.reads(access.userId, { kind: "project", workspaceId: task.workspaceId, projectId });
  return {
    fields: defs.map((def) => ({ ...def, value: values.get(def.fieldId) ?? null })),
    previousFields: elsewhere
      .filter(({ projectId }) => readable(projectId))
      .map(({ projectId: _hidden, ...field }) => field),
  };
}
