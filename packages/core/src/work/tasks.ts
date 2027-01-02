// Resolución de tareas desde la base (TRD §6): su workspace, proyecto, tablero y padre salen de sus
// filas, nunca del cliente. Una tarea se nombra por su UUID o por su clave (`FOC-42`, DP-09); una
// ajena, inexistente o mal formada es `NotFound`.
//
// Orden de bloqueo de lo que cambia una tarea (TRD D43, D47): workspace → proyecto → tablero
// (`FOR SHARE`) → tarea (`FOR NO KEY UPDATE`) → columna destino (`FOR NO KEY UPDATE`, para repartir
// posiciones). La gestión de columnas toma el tablero en `FOR NO KEY UPDATE` antes de tocar sus
// tareas, así que nunca se cruza con quien ya tiene una tarea. Sin el tablero en `FOR SHARE`, un
// movimiento con la tarea ya bloqueada esperaría la columna que un borrado de columna tiene, y el
// borrado esperaría la tarea: un ciclo que ningún test puede forzar (no hay sentencia entre ambos
// bloqueos donde abrir la ventana), por eso queda escrito aquí.
import { and, eq, inArray, ne, or, type SQL, sql } from "drizzle-orm";
import {
  type Action,
  type Actor,
  authorize,
  missingAssignment,
  guestLevels,
  onlyWorkspaceOf,
  type ResolvedResource,
} from "../auth/can";
import type { Tx } from "../db/client";
import { member, organization } from "../db/schema/auth";
import { grants } from "../db/schema/grants";
import { boards, columns, tasks } from "../db/schema/work";
import { Conflict, NotFound } from "../errors";
import { uuidOrNull } from "../schemas/id";
import { lockBoard, requireReadCommitted, resolveProject } from "./resolve";

export type ResolvedTask = Extract<ResolvedResource, { kind: "task" }> & {
  boardId: string;
  columnId: string | null;
  trashed: boolean;
  title: string;
  position: string;
};

export const TASK_KEY = /^([A-Za-z]{2,5})-([1-9]\d{0,8})$/;

/**
 * Algún grant del usuario alcanza la fila de `tasks` de la consulta (con `boards` unida): sobre su
 * proyecto, ella o su padre. Es la regla de lectura de un guest en `can()`, como filtro SQL para
 * resolver y listar sin traer lo que luego se descartaría; `can()` sigue decidiendo (TRD D49).
 * Con una acción, solo los grants cuyo nivel la permite.
 */
export function guestGrantReaches(userId: string, action: Action = "task.read"): SQL<boolean> {
  return sql<boolean>`EXISTS (SELECT 1 FROM ${grants} WHERE ${grants.userId} = ${userId}
    AND ${grants.workspaceId} = ${tasks.workspaceId}
    AND ${inArray(grants.level, guestLevels(action))}
    AND ((${grants.resourceType} = 'project' AND ${grants.resourceId} = ${boards.projectId})
      OR (${grants.resourceType} = 'task'
        AND ${grants.resourceId} IN (${tasks.id}, ${tasks.parentId}))))`;
}

/**
 * El id de la tarea que nombra `ref` (UUID o clave); `null` si no existe. Con un actor, solo entre
 * los workspaces de los que es miembro (con un token limitado a uno, solo ese) y, si es guest, solo si
 * algún grant suyo alcanza la tarea
 * (su proyecto, ella o su padre: la regla de lectura de `can()`), en una sola consulta: una tarea
 * que no puede ver y una inexistente cuestan lo mismo y responden igual
 * (escalation.key-enumeration-no-leak). El resto de permisos los decide `can()` después.
 */
async function taskIdOf(tx: Tx, ref: string, actor?: Actor): Promise<string | null> {
  const id = uuidOrNull(ref);
  const key = id === null ? TASK_KEY.exec(ref.trim()) : null;
  if (id === null && key === null) return null;
  const named =
    id !== null
      ? eq(tasks.id, id)
      : and(eq(organization.key, key![1]!.toUpperCase()), eq(tasks.number, Number(key![2])));
  if (actor === undefined || actor.via === "system") {
    if (id !== null) return id;
    const [row] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .innerJoin(organization, eq(organization.id, tasks.workspaceId))
      .where(named);
    return row?.id ?? null;
  }
  const only = onlyWorkspaceOf(actor);
  const [row] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(organization, eq(organization.id, tasks.workspaceId))
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(
      member,
      and(eq(member.organizationId, tasks.workspaceId), eq(member.userId, actor.userId)),
    )
    .where(
      and(
        named,
        only === null ? undefined : eq(tasks.workspaceId, only),
        or(ne(member.role, "guest"), guestGrantReaches(actor.userId)),
      ),
    );
  return row?.id ?? null;
}

export async function resolveTask(
  tx: Tx,
  ref: string,
  lock?: "key share" | "share" | "no key update" | "update",
  actor?: Actor,
): Promise<ResolvedTask> {
  const id = await taskIdOf(tx, ref, actor);
  if (id === null) throw new NotFound("task");
  if (lock !== undefined) {
    // Se bloquea la fila sola: con el join, Postgres revisaría tras la espera la fila nueva contra
    // el tablero viejo y una tarea recién transferida parecería no existir.
    const [locked] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, id))
      .for(lock);
    if (locked === undefined) throw new NotFound("task");
  }
  const [row] = await tx
    .select({
      id: tasks.id,
      workspaceId: tasks.workspaceId,
      projectId: boards.projectId,
      boardId: tasks.boardId,
      columnId: tasks.columnId,
      parentId: tasks.parentId,
      deletedAt: tasks.deletedAt,
      title: tasks.title,
      position: tasks.position,
    })
    .from(tasks)
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .where(eq(tasks.id, id));
  if (row === undefined) throw new NotFound("task");
  return {
    kind: "task",
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    taskId: row.id,
    parentTaskId: row.parentId,
    boardId: row.boardId,
    columnId: row.columnId,
    trashed: row.deletedAt !== null,
    title: row.title,
    position: row.position,
  };
}

/**
 * Una tarea que el actor puede cambiar (`task.write`, o `task.comment` para comentarla), fuera de la papelera y de un proyecto
 * archivado, con su tablero en `FOR SHARE` y ella en `FOR NO KEY UPDATE`: los cambios sobre una
 * misma tarea van de uno en uno, y una transferencia (que cambia su tablero) espera. La
 * transferencia pide `update`: cambiar `board_id` toca la clave `(id, board_id)` de las subtareas, y
 * tomarlo desde el principio evita subir de `NO KEY UPDATE` a `UPDATE` con otro esperando.
 * Restaurar y eliminar para siempre piden `allowTrashed`: es lo único que se hace con una tarea en la
 * papelera. Eliminarla, también en un proyecto archivado (`allowArchived`).
 */
export async function writableTask(
  tx: Tx,
  actor: Actor,
  ref: string,
  options: {
    lock?: "no key update" | "update";
    allowTrashed?: boolean;
    action?: "task.write" | "task.comment" | "task.purge";
    allowArchived?: boolean;
  } = {},
): Promise<ResolvedTask> {
  const {
    lock = "no key update",
    allowTrashed = false,
    allowArchived = false,
    action = "task.write",
  } = options;
  const found = await resolveTask(tx, ref, undefined, actor);
  const project = await resolveProject(tx, found.projectId, "share");
  await authorize(tx, actor, action, found);
  if (project.archived && !allowArchived) throw new Conflict("project_archived");
  await lockBoard(tx, found.boardId, "share");
  const task = await resolveTask(tx, found.taskId, lock);
  // Se transfirió entre la resolución y el bloqueo: se reintenta desde fuera.
  if (task.boardId !== found.boardId) throw new Conflict("task_changed");
  // Lo que un token puede cambia con los asignados: mientras esperaba pudo dejar de tenerla.
  if (actor.via === "token") await authorize(tx, actor, action, task);
  if (task.trashed && !allowTrashed) throw new Conflict("task_trashed");
  // El bloqueo solo ordena; para contar y posicionar hay que ver lo confirmado.
  await requireReadCommitted(tx);
  return task;
}

/** Bloquea (`FOR NO KEY UPDATE`) las subtareas de `parentId`, tras su padre (TRD D47). */
export async function lockSubtasks(tx: Tx, parentId: string): Promise<void> {
  await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.parentId, parentId))
    .for("no key update");
}

/** Las subtareas que se fueron a la papelera con su padre (mismo `deleted_at`) y vuelven con él. */
export const trashedWith = (parentId: string): SQL =>
  sql`${tasks.deletedAt} = (SELECT deleted_at FROM tasks WHERE id = ${parentId})`;

type Parent = Pick<ResolvedTask, "taskId" | "workspaceId" | "projectId">;

/** Las subtareas que impiden a un actor llevarse `parent`, aunque pueda cambiarlo: con un token, las que
 * no tiene asignadas (DP-40). `carried` dice cuáles van con él; sin decirlo, todas. */
async function subtasksInTheWay(
  tx: Tx,
  actor: Actor,
  parent: Parent,
  carried: SQL | undefined,
): Promise<string[]> {
  if (actor.via !== "token") return [];
  const rows = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.parentId, parent.taskId), carried));
  const ids = rows.map(({ id }) => id);
  return [...(await missingAssignment(tx, actor, parent.workspaceId, ids))];
}

/** Para decir de antemano si podrá llevárselas. */
export const mayCarrySubtasks = async (
  tx: Tx,
  actor: Actor,
  parent: Parent,
  carried?: SQL,
): Promise<boolean> => (await subtasksInTheWay(tx, actor, parent, carried)).length === 0;

/** Antes de enviar a la papelera, restaurar o transferir `parent`, con sus subtareas ya bloqueadas. */
export async function authorizeSubtasks(
  tx: Tx,
  actor: Actor,
  parent: Parent,
  carried?: SQL,
): Promise<void> {
  const [taskId] = await subtasksInTheWay(tx, actor, parent, carried);
  if (taskId === undefined) return;
  // Por `authorize`, que no le dice que existe a quien no puede leerla (un token con solo `write`).
  await authorize(tx, actor, "task.write", {
    kind: "task",
    workspaceId: parent.workspaceId,
    projectId: parent.projectId,
    taskId,
    parentTaskId: parent.taskId,
  });
}

/**
 * Turno para repartir posiciones de tarjetas en una columna (crear, mover, transferir): dos que
 * sueltan en el mismo hueco a la vez no reciben la misma clave (race.concurrent-moves-same-slot).
 * `FOR NO KEY UPDATE` no frena a quien solo la referencia por clave foránea.
 */
export async function lockColumnPositions(tx: Tx, columnId: string): Promise<void> {
  const [row] = await tx
    .select({ id: columns.id })
    .from(columns)
    .where(eq(columns.id, columnId))
    .for("no key update");
  if (row === undefined) throw new NotFound("column");
  await requireReadCommitted(tx);
}

/** Se le puede decir que lo guardado ya era eso. A un token que solo escribe, no: averiguaría lo que hay
 * probando valores. */
export const maySeeStored = (actor: Actor): boolean =>
  actor.via !== "token" || actor.scopes.includes("read");

/** `HH:MM:SS` de Postgres a `HH:MM`, el formato de entrada y de los eventos. */
export function shortTime(value: string | null): string | null {
  return value === null ? null : value.slice(0, 5);
}
