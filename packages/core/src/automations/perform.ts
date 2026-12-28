// Las acciones de una regla sobre su tarea, con los permisos de quien la creó (TRD D118). Cada una pasa
// por el caso de uso que usaría una persona, dentro de la transacción de la regla: los permisos, los
// bloqueos y los eventos son los mismos. Lo que nombra se comprueba otra vez: la regla es de antes.
import { and, asc, eq, inArray } from "drizzle-orm";
import { type Actor, authorize } from "../auth/can";
import { taskReaders } from "../comments/mentions";
import type { Tx } from "../db/client";
import { organization } from "../db/schema/auth";
import { columns, projects, taskAssignees, tasks } from "../db/schema/work";
import { NotFound } from "../errors";
import { eventActor } from "../events/actor";
import type { AutomationAction, AutomationPlace, TemplateVariable } from "../schemas/automation";
import { createComment } from "../usecases/comments/create";
import type { WriteContext } from "../usecases/define";
import { addTag } from "../usecases/tasks/add-tag";
import { moveTask } from "../usecases/tasks/move";
import { setAssignees } from "../usecases/tasks/set-assignees";
import type { ResolvedTask } from "../work/tasks";
import { renderTemplate } from "./template";

/** La columna del tablero de la tarea: la nombrada, que `moveTask` comprueba, o la primera de esa
 * categoría. */
async function columnFor(tx: Tx, task: ResolvedTask, to: AutomationPlace): Promise<string> {
  if ("columnId" in to) return to.columnId;
  const [column] = await tx
    .select({ id: columns.id })
    .from(columns)
    .where(and(eq(columns.boardId, task.boardId), eq(columns.category, to.category)))
    .orderBy(asc(columns.position))
    .limit(1);
  if (column === undefined) throw new NotFound("column");
  return column.id;
}

/** Como está ahora: una acción anterior pudo moverla. */
async function templateValues(
  tx: Tx,
  task: ResolvedTask,
): Promise<Record<TemplateVariable, string>> {
  const [row] = await tx
    .select({
      tarea: tasks.title,
      prefix: organization.key,
      number: tasks.number,
      columna: columns.name,
      proyecto: projects.name,
    })
    .from(tasks)
    .innerJoin(columns, eq(columns.id, tasks.columnId))
    .innerJoin(organization, eq(organization.id, tasks.workspaceId))
    .innerJoin(projects, eq(projects.id, task.projectId))
    .where(eq(tasks.id, task.taskId));
  const { prefix, number, ...values } = row!;
  return { ...values, clave: `${prefix}-${number}` };
}

async function perform(
  { tx, emit }: Pick<WriteContext, "tx" | "emit">,
  actor: Actor,
  task: ResolvedTask,
  action: AutomationAction,
): Promise<void> {
  const { taskId } = task;
  switch (action.type) {
    case "move": {
      const columnId = await columnFor(tx, task, action.to);
      // No hay a quién preguntar si se da por hecha una tarea bloqueada: se queda donde está.
      await moveTask(tx, { actor, taskId, columnId, ifBlocked: "reject" });
      return;
    }
    case "assign":
      await setAssignees(tx, { actor, taskId, add: action.userIds, remove: [] });
      return;
    case "add_tag":
      await addTag(tx, { actor, taskId, tagId: action.tagId });
      return;
    case "comment": {
      const { template } = action;
      const bodyMd = renderTemplate(template, await templateValues(tx, task));
      await createComment(tx, { actor, taskId, bodyMd, mentionsFrom: template });
      return;
    }
    case "notify": {
      // Avisar a alguien de una tarea pide lo mismo que mencionarlo en ella.
      await authorize(tx, actor, "task.comment", task);
      const chosen = new Set(action.userIds);
      if (action.assignees) {
        const assigned = await tx
          .select({ userId: taskAssignees.userId })
          .from(taskAssignees)
          .where(eq(taskAssignees.taskId, taskId));
        for (const { userId } of assigned) chosen.add(userId);
      }
      const userIds = (await taskReaders(tx, task))
        .map(({ userId }) => userId)
        .filter((userId) => chosen.has(userId));
      if (userIds.length === 0) return;
      await emit({
        type: "automation.notified",
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        boardId: task.boardId,
        taskId,
        actor: eventActor(actor),
        payload: { title: task.title, userIds },
      });
    }
  }
}

/** Las columnas de destino, todas de una vez y siempre en el mismo orden: dos reglas que pasan por las
 * mismas en orden contrario no se esperan en círculo. */
async function lockTargets(
  tx: Tx,
  task: ResolvedTask,
  actions: readonly AutomationAction[],
): Promise<void> {
  const ids = new Set<string>();
  for (const action of actions) {
    if (action.type === "move") ids.add(await columnFor(tx, task, action.to));
  }
  if (ids.size < 2) return;
  await tx
    .select({ id: columns.id })
    .from(columns)
    .where(and(eq(columns.boardId, task.boardId), inArray(columns.id, [...ids])))
    .orderBy(asc(columns.id))
    .for("no key update");
}

/** Todas o ninguna: quien llama las hace en un punto de guardado. */
export async function performAll(
  ctx: Pick<WriteContext, "tx" | "emit">,
  actor: Actor,
  task: ResolvedTask,
  actions: readonly AutomationAction[],
): Promise<void> {
  await lockTargets(ctx.tx, task, actions);
  for (const action of actions) await perform(ctx, actor, task, action);
}
