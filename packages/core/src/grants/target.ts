// El recurso cuyos accesos se administran (PRD §6.4): lo resuelve la base y, antes de mirar quién
// administra, comprueba que quien pregunta lo puede ver. Un guest de otro recurso del mismo workspace
// recibe `NotFound`, no `Forbidden`: no debe saber que existe.
import { type Actor, authorize } from "../auth/can";
import { type GrantResourceType, grantResourceType } from "../auth/roles";
import type { Tx } from "../db/client";
import { Conflict, Forbidden, NotFound } from "../errors";
import { resolveProject } from "../work/resolve";
import { resolveTask } from "../work/tasks";
import { uuidOrNull } from "../schemas/id";

export interface AccessTarget {
  resourceType: GrantResourceType;
  resourceId: string;
  workspaceId: string;
  projectId: string;
  parentTaskId: string | null;
  /** Se puede dar acceso: lo archivado es de solo lectura (PRD §7). */
  open: boolean;
  trashed: boolean;
}

export async function visibleTarget(
  tx: Tx,
  actor: Actor,
  target: { resourceType: string; resourceId: string },
): Promise<AccessTarget> {
  const type = grantResourceType.safeParse(target.resourceType);
  const id = uuidOrNull(target.resourceId);
  if (!type.success || id === null) throw new NotFound("grant_target");
  if (type.data === "project") {
    const project = await resolveProject(tx, id);
    await authorize(tx, actor, "project.read", project);
    const { workspaceId, projectId } = project;
    return {
      resourceType: "project",
      resourceId: projectId,
      workspaceId,
      projectId,
      parentTaskId: null,
      open: !project.archived,
      trashed: false,
    };
  }
  const task = await resolveTask(tx, id);
  await authorize(tx, actor, "task.read", task);
  const { workspaceId, projectId, taskId, parentTaskId } = task;
  const { archived } = await resolveProject(tx, projectId);
  return {
    resourceType: "task",
    resourceId: taskId,
    workspaceId,
    projectId,
    parentTaskId,
    open: !archived,
    trashed: task.trashed,
  };
}

/** Dar acceso a lo archivado o a lo que está en la papelera se rechaza. Sin
 * bloquear el recurso: archivarlo justo después deja el mismo acceso que haberlo dado antes. */
export async function requireOpenTarget(
  tx: Tx,
  target: { resourceType: GrantResourceType; resourceId: string },
): Promise<void> {
  let projectId = target.resourceId;
  if (target.resourceType === "task") {
    const task = await resolveTask(tx, target.resourceId);
    if (task.trashed) throw new Conflict("task_trashed");
    projectId = task.projectId;
  }
  if ((await resolveProject(tx, projectId)).archived) throw new Conflict("project_archived");
}

/** Owner y admin, con sesión: ningún token administra (DP-16). En la papelera no se administra nada. */
export async function authorizeAccess(tx: Tx, actor: Actor, target: AccessTarget): Promise<void> {
  const { workspaceId } = target;
  await authorize(tx, actor, "members.manage", { kind: "workspace", workspaceId });
  if (actor.via !== "session") throw new Forbidden("workspace", "members.manage");
  if (target.trashed) throw new Conflict("task_trashed");
}
