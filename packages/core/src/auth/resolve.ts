// Resolución de recursos desde la base (TRD §6): `can()` nunca recibe un workspace deducido de lo
// que manda el cliente. Proyectos y tareas se resuelven igual cuando existan sus tablas (F1).
import { eq, sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { organization } from "../db/schema/auth";
import { tasks } from "../db/schema/work";
import { NotFound } from "../errors";
import type { ResolvedResource } from "./can";
import { uuidOrNull } from "../schemas/id";
import type { GrantResourceType } from "./roles";

export async function resolveWorkspace(
  tx: Tx,
  workspaceId: string,
): Promise<Extract<ResolvedResource, { kind: "workspace" }>> {
  const id = uuidOrNull(workspaceId);
  if (id === null) throw new NotFound("workspace");
  const [row] = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, id));
  if (row === undefined) throw new NotFound("workspace");
  return { kind: "workspace", workspaceId: row.id };
}

/**
 * Como `resolveWorkspace`, para escribir en sus personas e invitaciones, bloqueándolo primero:
 * todos esos casos de uso bloquean en el mismo orden (workspace, invitado, membresía, invitación)
 * para que dos operaciones no se esperen en círculo.
 * - `accept`: `FOR KEY SHARE`; borrar el workspace (`FOR UPDATE`) espera a que confirme.
 * - `manage`: `FOR NO KEY UPDATE`; además, las gestiones de personas de un workspace van de una en
 *   una, así que la autorización que viene después ve el rol de quien actúa tras la anterior (dos
 *   admins que se degradan a la vez no pasan los dos).
 */
export async function lockWorkspaceForWrite(
  tx: Tx,
  workspaceId: string,
  mode: "accept" | "manage",
): Promise<Extract<ResolvedResource, { kind: "workspace" }>> {
  const id = uuidOrNull(workspaceId);
  if (id === null) throw new NotFound("workspace");
  const [row] = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, id))
    .for(mode === "accept" ? "key share" : "no key update");
  if (row === undefined) throw new NotFound("workspace");
  return { kind: "workspace", workspaceId: row.id };
}

/** Antes de escribir un grant sobre una tarea: quien la elimina para siempre espera a que se confirme y
 * se lo lleva (`purgeTasks`); si llegó antes, después ya no existe. Va antes que la invitación, en el
 * mismo orden que la purga. */
export async function lockGrantTarget(
  tx: Tx,
  target: { resourceType: string; resourceId: string },
): Promise<void> {
  const id = target.resourceType === "task" ? uuidOrNull(target.resourceId) : null;
  if (id === null) return;
  await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id)).for("key share");
}

/** Workspace del recurso al que apunta un grant (vista `grant_targets`), o `null` si no existe. */
export async function resolveGrantTarget(
  tx: Tx,
  target: { resourceType: GrantResourceType; resourceId: string },
): Promise<string | null> {
  // node-postgres y PGlite devuelven `rows`; el tipo genérico de Drizzle no lo sabe.
  const result = (await tx.execute(
    sql`SELECT workspace_id FROM grant_targets
        WHERE resource_type = ${target.resourceType} AND resource_id = ${target.resourceId}`,
  )) as unknown as { rows: { workspace_id: string }[] };
  return result.rows[0]?.workspace_id ?? null;
}
