// Función de permisos (TRD §6, PRD §5). Solo la llaman los casos de uso de `core`, con el recurso
// ya resuelto desde la base: la membresía se busca en el workspace del recurso, nunca en el activo.
// Consulta la base en cada llamada, así que quitar una membresía o un grant surte efecto enseguida.
import { and, eq, inArray, or } from "drizzle-orm";
import type { Tx } from "../db/client";
import { inUuids } from "../db/in-uuids";
import { member } from "../db/schema/auth";
import { grants } from "../db/schema/grants";
import { taskAssignees } from "../db/schema/work";
import { Forbidden, type ForbiddenReason, NotFound } from "../errors";
import type { Scope } from "../tokens/values";
import type { GrantLevel, MemberRole } from "./roles";

export const ACTIONS = [
  "workspace.read",
  "workspace.subscribe",
  "workspace.manage",
  "workspace.delete",
  "workspace.transfer",
  "workspace.leave",
  "workspace.activity",
  "members.list",
  "members.manage",
  "structure.create",
  "structure.manage",
  "project.read",
  "project.write",
  "task.read",
  "task.comment",
  "task.write",
  "task.focus",
  "task.purge",
  "resource.people",
  "comment.moderate",
  "automation.manage",
  "tokens.manage",
  "pomodoro.use",
] as const;
export type Action = (typeof ACTIONS)[number];

export type Actor =
  | { via: "session"; userId: string; activeWorkspaceId: string | null }
  | {
      via: "token";
      userId: string;
      activeWorkspaceId: string | null;
      scopes: readonly Scope[];
      /** El único workspace que alcanza; `null`, todos los de la cuenta (PRD DP-41). */
      onlyWorkspaceId: string | null;
      tokenId: string;
      client: "cli" | "mcp";
      clientLabel?: string;
    }
  | { via: "system" }
  | {
      via: "automation";
      userId: string;
      workspaceId: string;
      automationId: string;
      /** De qué evento viene todo, y cuántas reglas seguidas van con esta. */
      chain?: { id: string; depth: number };
    };

/** Recurso resuelto por `core` desde la base, con su workspace, proyecto y tarea padre. */
export type ResolvedResource =
  | { kind: "account" }
  | { kind: "workspace"; workspaceId: string }
  | { kind: "project"; workspaceId: string; projectId: string }
  | {
      kind: "task";
      workspaceId: string;
      projectId: string;
      taskId: string;
      parentTaskId: string | null;
    };

/** Scope que un token necesita para cada acción; `null`, solo con sesión: ni un token ni una
 * automatización (TRD §6, PRD §5.7). */
const TOKEN_SCOPE: Record<Action, Scope | null> = {
  "workspace.read": "read",
  "workspace.subscribe": "read",
  "workspace.activity": "read",
  "members.list": "read",
  "project.read": "read",
  "task.read": "read",
  "resource.people": "read",
  "project.write": "write",
  "task.comment": "write",
  "task.write": "write",
  "structure.create": "write",
  "task.focus": "pomodoro",
  "pomodoro.use": "pomodoro",
  "workspace.manage": null,
  "workspace.delete": null,
  "workspace.transfer": null,
  "workspace.leave": null,
  "members.manage": null,
  "structure.manage": null,
  "task.purge": null,
  "comment.moderate": null,
  "automation.manage": null,
  "tokens.manage": null,
};

const ROLE_ACTIONS: Record<Exclude<MemberRole, "guest">, ReadonlySet<Action>> = {
  // No se va: antes transfiere la propiedad (PRD DP-11).
  owner: new Set(
    ACTIONS.filter((a) => a !== "workspace.leave" && a !== "tokens.manage" && a !== "pomodoro.use"),
  ),
  admin: new Set(
    ACTIONS.filter(
      (a) =>
        a !== "workspace.delete" &&
        a !== "workspace.transfer" &&
        a !== "tokens.manage" &&
        a !== "pomodoro.use",
    ),
  ),
  member: new Set<Action>([
    "workspace.leave",
    "workspace.read",
    "workspace.subscribe",
    "workspace.activity",
    "members.list",
    "structure.create",
    "project.read",
    "project.write",
    "task.read",
    "task.comment",
    "task.write",
    "task.focus",
    "resource.people",
  ]),
};

/** Lo que un rol (no guest) permite en su workspace: la misma regla que `can()` aplica tras leer
 * la membresía. Para quien decide por muchas cuentas a la vez con una sola consulta (el reparto en
 * tiempo real); un guest nunca tiene acciones de workspace más allá de leerlo y salir. */
export function roleAllows(role: MemberRole, action: Action): boolean {
  return role !== "guest" && ROLE_ACTIONS[role].has(action);
}

/** Acciones sobre algo que quien no las tiene no ve (el canal del workspace, su bitácora): al
 * denegarlas, `NotFound` aunque pueda leer el workspace. */
const INVISIBLE_ACTIONS: ReadonlySet<Action> = new Set([
  "workspace.subscribe",
  "workspace.activity",
]);

const LEVEL_RANK: Record<GrantLevel, number> = { view: 0, comment: 1, edit: 2 };

/** Nivel de grant mínimo para cada acción de un guest sobre un recurso; el resto, nunca. */
const GUEST_LEVEL: Partial<Record<Action, GrantLevel>> = {
  "project.read": "view",
  "task.read": "view",
  "resource.people": "view",
  "task.comment": "comment",
  "task.write": "edit",
  "task.focus": "edit",
  "project.write": "edit",
};

/** Los niveles de grant con los que un guest puede hacerla: para filtrar en SQL con la misma regla. */
export function guestLevels(action: Action): GrantLevel[] {
  const needed = GUEST_LEVEL[action];
  if (needed === undefined) return [];
  const levels = Object.keys(LEVEL_RANK) as GrantLevel[];
  return levels.filter((level) => LEVEL_RANK[level] >= LEVEL_RANK[needed]);
}

/** El único workspace que alcanza el actor, sea cual sea su rol en los demás; `null`, sin límite. Lo que
 * se lee de toda la cuenta (sus workspaces, sus avisos, su foco) se filtra con él; lo demás pasa por
 * `can()`, que ya lo mira. */
export function onlyWorkspaceOf(actor: Actor): string | null {
  if (actor.via === "automation") return actor.workspaceId;
  return actor.via === "token" ? actor.onlyWorkspaceId : null;
}

/** Si la vía del actor admite la acción, antes de mirar su rol o sus grants. */
export function scopeAllows(actor: Actor, action: Action): boolean {
  const scope = TOKEN_SCOPE[action];
  if (scope === null) return actor.via === "session" || actor.via === "system";
  return actor.via !== "token" || actor.scopes.includes(scope);
}

/** Recurso al que apunta la acción: una acción de proyecto con una tarea se evalúa sobre su
 * proyecto, para que un grant de tarea nunca dé acceso al proyecto (PRD §5.3). */
function targetOf(action: Action, resource: ResolvedResource): ResolvedResource {
  if (resource.kind === "task" && (action === "project.read" || action === "project.write")) {
    return { kind: "project", workspaceId: resource.workspaceId, projectId: resource.projectId };
  }
  return resource;
}

/** Acción de lectura del recurso: decide entre `NotFound` y `Forbidden`. */
function readActionOf(resource: ResolvedResource): Action | null {
  switch (resource.kind) {
    case "account":
      return null;
    case "workspace":
      return "workspace.read";
    case "project":
      return "project.read";
    case "task":
      return "task.read";
  }
}

export async function can(
  tx: Tx,
  actor: Actor,
  action: Action,
  requested: ResolvedResource,
): Promise<boolean> {
  return (await denial(tx, actor, action, requested)) === null;
}

/** Por qué no puede, o `null` si puede: para quien tiene que decirlo además de impedirlo. */
export async function denial(
  tx: Tx,
  actor: Actor,
  action: Action,
  requested: ResolvedResource,
): Promise<"denied" | ForbiddenReason | null> {
  const resource = targetOf(action, requested);
  const role = await allowedAs(tx, actor, action, resource);
  if (role === null) return "denied";
  // Con un token, member y guest solo cambian las tareas que tienen asignadas (PRD §5.7, DP-40).
  if (actor.via !== "token" || action !== "task.write" || resource.kind !== "task") return null;
  if (role === "owner" || role === "admin") return null;
  const missing = await unassigned(tx, actor.userId, [resource.taskId]);
  return missing.size === 0 ? null : "task_not_assigned";
}

/** De estas tareas de un workspace, las que un token no puede cambiar porque su cuenta no las tiene
 * asignadas: la misma regla que `denial`, con dos consultas sean las que sean. No dice nada de lo demás
 * que hace falta para cambiarlas. */
export async function missingAssignment(
  tx: Tx,
  actor: Actor,
  workspaceId: string,
  taskIds: readonly string[],
): Promise<Set<string>> {
  if (actor.via !== "token" || taskIds.length === 0) return new Set();
  const role = await roleIn(tx, actor.userId, workspaceId);
  if (role === "owner" || role === "admin") return new Set();
  return unassigned(tx, actor.userId, taskIds);
}

async function unassigned(
  tx: Tx,
  userId: string,
  taskIds: readonly string[],
): Promise<Set<string>> {
  const rows = await tx
    .select({ taskId: taskAssignees.taskId })
    .from(taskAssignees)
    .where(and(inUuids(taskAssignees.taskId, taskIds), eq(taskAssignees.userId, userId)));
  const own = new Set(rows.map(({ taskId }) => taskId));
  return new Set(taskIds.filter((id) => !own.has(id)));
}

async function roleIn(tx: Tx, userId: string, workspaceId: string): Promise<MemberRole | null> {
  const [membership] = await tx
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, workspaceId), eq(member.userId, userId)));
  return membership === undefined ? null : (membership.role as MemberRole);
}

/** Como qué se le permite por su vía, su rol y sus grants; `null` si no se le permite. */
async function allowedAs(
  tx: Tx,
  actor: Actor,
  action: Action,
  resource: ResolvedResource,
): Promise<MemberRole | "system" | "account" | null> {
  if (actor.via === "system") return "system";
  if (!scopeAllows(actor, action)) return null;

  if (resource.kind === "account") {
    // Una automatización actúa solo dentro de su workspace, nunca sobre la cuenta.
    if (actor.via === "automation") return null;
    return action === "tokens.manage" || action === "pomodoro.use" ? "account" : null;
  }
  if (action === "tokens.manage" || action === "pomodoro.use") return null;
  // Una automatización actúa con los permisos actuales de quien la creó, solo en su workspace; un token
  // limitado a uno, con los de su cuenta, solo en ese.
  const only = onlyWorkspaceOf(actor);
  if (only !== null && only !== resource.workspaceId) return null;

  const role = await roleIn(tx, actor.userId, resource.workspaceId);
  if (role === null) return null;
  if (role !== "guest") return roleAllows(role, action) ? role : null;

  if (action === "workspace.read" || action === "workspace.leave") return role;
  const needed = GUEST_LEVEL[action];
  if (needed === undefined || resource.kind === "workspace") return null;
  return (await guestAllows(tx, actor.userId, resource, needed)) ? role : null;
}

/** PRD §5.3–5.4: grants sobre el proyecto, la tarea y su tarea padre; basta con que uno alcance. */
async function guestAllows(
  tx: Tx,
  userId: string,
  resource: Extract<ResolvedResource, { kind: "project" | "task" }>,
  needed: GrantLevel,
): Promise<boolean> {
  // Solo los grants que alcanzan al recurso: su proyecto y, si es una tarea, ella y su padre. Un
  // grant de tarea no da acceso al proyecto ni al tablero.
  const projectGrant = and(
    eq(grants.resourceType, "project"),
    eq(grants.resourceId, resource.projectId),
  );
  const taskIds =
    resource.kind === "task"
      ? [resource.taskId, ...(resource.parentTaskId === null ? [] : [resource.parentTaskId])]
      : [];
  const applicable =
    taskIds.length === 0
      ? projectGrant
      : or(projectGrant, and(eq(grants.resourceType, "task"), inArray(grants.resourceId, taskIds)));
  const rows = await tx
    .select({ level: grants.level })
    .from(grants)
    .where(
      and(eq(grants.userId, userId), eq(grants.workspaceId, resource.workspaceId), applicable),
    );
  return rows.some((grant) => LEVEL_RANK[grant.level as GrantLevel] >= LEVEL_RANK[needed]);
}

/**
 * Lanza si el actor no puede hacer la acción. Sin poder leer el recurso, `NotFound`, para no
 * revelar que existe; pudiendo leerlo, `Forbidden` (PRD §5.4).
 */
export async function authorize(
  tx: Tx,
  actor: Actor,
  action: Action,
  resource: ResolvedResource,
): Promise<void> {
  const why = await denial(tx, actor, action, resource);
  if (why === null) return;
  const target = targetOf(action, resource);
  const read = readActionOf(target);
  const name = target.kind;
  if (
    read !== null &&
    read !== action &&
    !INVISIBLE_ACTIONS.has(action) &&
    (await can(tx, actor, read, target))
  ) {
    throw new Forbidden(name, action, why === "denied" ? undefined : why);
  }
  if (read === null) throw new Forbidden(name, action);
  throw new NotFound(name);
}
