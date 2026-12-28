// Dependencias entre tareas (PRD §8.1, D116). Cambiar una exige escribir en las dos tareas; una de otro
// workspace, o que no se puede ver, no existe. Los cambios de un workspace van de uno en uno: dos a la
// vez podrían cerrar un ciclo que ninguno de los dos ve.
//
// Bloqueos: proyectos → tableros (`FOR SHARE`) → tareas (`FOR NO KEY UPDATE`: nadie las
// envía a la papelera a medias), cada grupo por su id y las
// tareas padre antes que las subtareas, como quien transfiere o elimina una tarea con las suyas.
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Actor, authorize } from "../auth/can";
import { readerIn } from "../auth/read-access";
import type { Tx } from "../db/client";
import { organization } from "../db/schema/auth";
import { taskDependencies } from "../db/schema/dependencies";
import { boards, columns, tasks } from "../db/schema/work";
import { Conflict, Invalid, NotFound } from "../errors";
import {
  type DependencyKind,
  dependencyKind,
  type DependencyType,
  type DependencyView,
} from "../schemas/dependency";
import { lockBoard, requireReadCommitted, resolveProject } from "./resolve";
import { type ResolvedTask, resolveTask } from "./tasks";

export interface TaskDependency {
  relation: DependencyView;
  taskId: string;
  key: string;
  title: string;
  /** Su columna es de categoría hecha o cerrada: si bloqueaba, ya no. */
  done: boolean;
}

export type IfBlocked = "reject";

const sorted = (ids: Iterable<string>) => [...new Set(ids)].toSorted();

/** Las dos tareas, que el actor puede cambiar, y los cambios de dependencias del workspace en espera. */
export async function dependencyPair(
  tx: Tx,
  actor: Actor,
  input: { taskId: string; otherTaskId: string },
): Promise<{ task: ResolvedTask; other: ResolvedTask }> {
  const found = [
    await resolveTask(tx, input.taskId, undefined, actor),
    await resolveTask(tx, input.otherTaskId, undefined, actor),
  ] as const;
  if (found[0].workspaceId !== found[1].workspaceId) throw new NotFound("task");
  // Leer, además de escribir: lo que se contesta (ya hay otra, cerraría un ciclo) dice lo que hay.
  const authorizeBoth = async (both: readonly ResolvedTask[]) => {
    for (const task of both) {
      await authorize(tx, actor, "task.read", task);
      await authorize(tx, actor, "task.write", task);
    }
  };
  await authorizeBoth(found);
  if (found[0].taskId === found[1].taskId) throw new Invalid("dependency_self", ["otherTaskId"]);

  for (const projectId of sorted(found.map((task) => task.projectId))) {
    const project = await resolveProject(tx, projectId, "share");
    if (project.archived) throw new Conflict("project_archived");
  }
  for (const boardId of sorted(found.map((task) => task.boardId))) {
    await lockBoard(tx, boardId, "share");
  }
  const parents = sorted(found.map((task) => task.parentTaskId ?? task.taskId));
  const children = sorted(
    found.flatMap((task) => (task.parentTaskId === null ? [] : [task.taskId])),
  );
  for (const taskId of [...parents, ...children]) {
    await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, taskId)).for("no key update");
  }
  await requireReadCommitted(tx);
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`foco.dependencies:${found[0].workspaceId}`}, 0))`,
  );
  const [task, other] = [
    await resolveTask(tx, found[0].taskId),
    await resolveTask(tx, found[1].taskId),
  ];
  // Mientras esperaba su turno pudo perder el acceso, también porque la tarea cambió de proyecto.
  await authorizeBoth([task, other]);
  // Se transfirió entre la resolución y el bloqueo: se reintenta desde fuera.
  if (task.boardId !== found[0].boardId || other.boardId !== found[1].boardId) {
    throw new Conflict("task_changed");
  }
  if (task.trashed || other.trashed) throw new Conflict("task_trashed");
  return { task, other };
}

/** Cómo se guarda lo que se pide desde `taskId`. */
export function storedDirection(
  relation: DependencyKind,
  taskId: string,
  otherTaskId: string,
): { fromTaskId: string; toTaskId: string; type: DependencyType } {
  const parsed = dependencyKind.safeParse(relation);
  if (!parsed.success) throw new Invalid("dependency_relation_invalid", ["relation"]);
  return parsed.data === "blocked_by"
    ? { fromTaskId: otherTaskId, toTaskId: taskId, type: "blocks" }
    : { fromTaskId: taskId, toTaskId: otherTaskId, type: parsed.data };
}

/** Cómo se ve una guardada desde una de sus tareas. */
export function viewFrom(
  taskId: string,
  stored: { fromTaskId: string; type: DependencyType },
): DependencyView {
  if (stored.type === "relates_to" || stored.fromTaskId === taskId) return stored.type;
  return stored.type === "blocks" ? "blocked_by" : "duplicated_by";
}

/** La que une dos tareas, en cualquier dirección. */
export const betweenTasks = (one: string, two: string) =>
  or(
    and(eq(taskDependencies.fromTaskId, one), eq(taskDependencies.toTaskId, two)),
    and(eq(taskDependencies.fromTaskId, two), eq(taskDependencies.toTaskId, one)),
  );

/** `from` ya depende de `to`, directamente o a través de otras: que la bloquee cerraría un ciclo. Cuentan
 * las de la papelera, que pueden volver. */
export async function closesCycle(tx: Tx, from: string, to: string): Promise<boolean> {
  const { rows } = (await tx.execute(sql`
    WITH RECURSIVE reach(id) AS (
      SELECT ${taskDependencies.toTaskId} FROM ${taskDependencies}
        WHERE ${taskDependencies.type} = 'blocks' AND ${taskDependencies.fromTaskId} = ${to}
      UNION
      SELECT ${taskDependencies.toTaskId} FROM ${taskDependencies}
        JOIN reach ON ${taskDependencies.fromTaskId} = reach.id
        WHERE ${taskDependencies.type} = 'blocks'
    )
    SELECT EXISTS (SELECT 1 FROM reach WHERE id = ${from}) AS found`)) as unknown as {
    rows: { found: boolean }[];
  };
  return rows[0]!.found;
}

/** Las de una tarea con las que el actor puede leer, sin las de la papelera. Quien llama ya ha autorizado
 * leer la tarea. */
export async function dependenciesOf(
  tx: Tx,
  actor: Actor,
  taskId: string,
): Promise<TaskDependency[]> {
  const stored = await tx
    .select({
      fromTaskId: taskDependencies.fromTaskId,
      toTaskId: taskDependencies.toTaskId,
      type: taskDependencies.type,
    })
    .from(taskDependencies)
    .where(or(eq(taskDependencies.fromTaskId, taskId), eq(taskDependencies.toTaskId, taskId)))
    .orderBy(taskDependencies.createdAt, taskDependencies.fromTaskId, taskDependencies.toTaskId);
  if (stored.length === 0) return [];
  const otherOf = (row: (typeof stored)[number]) =>
    row.fromTaskId === taskId ? row.toTaskId : row.fromTaskId;
  const rows = await tx
    .select({
      taskId: tasks.id,
      workspaceId: tasks.workspaceId,
      projectId: boards.projectId,
      parentTaskId: tasks.parentId,
      key: sql<string>`${organization.key} || '-' || ${tasks.number}`,
      title: tasks.title,
      category: columns.category,
    })
    .from(tasks)
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(organization, eq(organization.id, tasks.workspaceId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .where(and(inArray(tasks.id, stored.map(otherOf)), isNull(tasks.deletedAt)));
  // Todas son del workspace de la tarea.
  const reads =
    rows[0] === undefined ? () => false : await readerIn(tx, actor, rows[0].workspaceId);
  const readable = new Map<string, Omit<TaskDependency, "relation">>();
  for (const { key, title, category, ...place } of rows) {
    if (!reads({ kind: "task", ...place })) continue;
    const done = category === "done" || category === "closed";
    readable.set(place.taskId, { taskId: place.taskId, key, title, done });
  }
  return stored.flatMap((row) => {
    const other = readable.get(otherOf(row));
    return other === undefined ? [] : [{ relation: viewFrom(taskId, row), ...other }];
  });
}

/** Al pasar tareas a una columna: con `reject`, si es de hechas y algo que el actor puede leer bloquea a
 * alguna, se dice en vez de moverlas. Quien no lo pide las mueve igual (TRD D117). */
export async function checkBlocked(
  tx: Tx,
  actor: Actor,
  ifBlocked: IfBlocked | undefined,
  task: ResolvedTask,
  moves: readonly { taskId: string; category: string | null }[],
): Promise<void> {
  if (ifBlocked === undefined) return;
  // La respuesta dice algo de sus dependencias: un token que solo escribe no puede pedirla.
  await authorize(tx, actor, "task.read", task);
  const done = moves.filter((move) => move.category === "done").map((move) => move.taskId);
  if ((await blockersOf(tx, actor, done)).size > 0) throw new Conflict("task_blocked");
}

/** Las que bloquean, entre unas tareas que quien llama ya puede leer. */
export async function blocksAmong(
  tx: Tx,
  taskIds: readonly string[],
): Promise<{ fromTaskId: string; toTaskId: string }[]> {
  if (taskIds.length === 0) return [];
  const ids = [...taskIds];
  return tx
    .select({ fromTaskId: taskDependencies.fromTaskId, toTaskId: taskDependencies.toTaskId })
    .from(taskDependencies)
    .where(
      and(
        eq(taskDependencies.type, "blocks"),
        inArray(taskDependencies.fromTaskId, ids),
        inArray(taskDependencies.toTaskId, ids),
      ),
    )
    .orderBy(taskDependencies.createdAt, taskDependencies.fromTaskId, taskDependencies.toTaskId);
}

/** Quién bloquea cada tarea: las claves de las que el actor puede leer y no están hechas, cerradas ni en
 * la papelera. Una ya hecha o cerrada no está bloqueada. */
export async function blockersOf(
  tx: Tx,
  actor: Actor,
  taskIds: readonly string[],
): Promise<Map<string, string[]>> {
  const blockers = new Map<string, string[]>();
  if (taskIds.length === 0) return blockers;
  const blocked = alias(tasks, "blocked");
  const blockedColumn = alias(columns, "blocked_column");
  const open = (column: typeof columns | typeof blockedColumn) =>
    sql`coalesce(${column.category}, '') NOT IN ('done', 'closed')`;
  const rows = await tx
    .select({
      blockedId: blocked.id,
      taskId: tasks.id,
      workspaceId: tasks.workspaceId,
      projectId: boards.projectId,
      parentTaskId: tasks.parentId,
      key: sql<string>`${organization.key} || '-' || ${tasks.number}`,
    })
    .from(taskDependencies)
    .innerJoin(blocked, eq(blocked.id, taskDependencies.toTaskId))
    .leftJoin(blockedColumn, eq(blockedColumn.id, blocked.columnId))
    .innerJoin(tasks, eq(tasks.id, taskDependencies.fromTaskId))
    .leftJoin(columns, eq(columns.id, tasks.columnId))
    .innerJoin(boards, eq(boards.id, tasks.boardId))
    .innerJoin(organization, eq(organization.id, tasks.workspaceId))
    .where(
      and(
        inArray(taskDependencies.toTaskId, [...taskIds]),
        eq(taskDependencies.type, "blocks"),
        isNull(tasks.deletedAt),
        open(columns),
        open(blockedColumn),
      ),
    )
    .orderBy(tasks.number);
  // Las de un listado son de un solo workspace.
  if (rows[0] === undefined) return blockers;
  const reads = await readerIn(tx, actor, rows[0].workspaceId);
  for (const { blockedId, key, ...place } of rows) {
    if (!reads({ kind: "task", ...place })) continue;
    blockers.set(blockedId, [...(blockers.get(blockedId) ?? []), key]);
  }
  return blockers;
}
