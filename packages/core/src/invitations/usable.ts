// Si una invitación pendiente se puede aceptar por su forma: las comprobaciones que hace aceptar
// sobre la fila (rol, grant solo con guest y con su esquema, recurso del mismo workspace). La usan
// la página de la invitación y el inicio tras entrar, para no mostrar ni elegir una que aceptar
// rechazaría. Estado y caducidad los comprueba quien la lee.
import { eq, sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import { projects, tasks } from "../db/schema/work";
import { resolveGrantTarget } from "../auth/resolve";
import type { GrantLevel, GrantResourceType } from "../auth/roles";
import { grantSpec, invitationRole } from "../schemas/invitation";

/** `name` es `null` si la tarea está en la papelera: su título no se enseña (PRD, papelera). */
export type InvitationAccess =
  | { kind: "role"; role: "admin" | "member" }
  | { kind: "guest"; resourceType: GrantResourceType; level: GrantLevel; name: string | null };

/** El acceso que da la invitación, o `null` si aceptarla la rechazaría (fila manipulada). */
export async function usableAccess(
  tx: Tx,
  row: { workspaceId: string; role: string | null; grant: unknown },
): Promise<InvitationAccess | null> {
  const role = invitationRole.safeParse(row.role ?? "member");
  if (!role.success || (role.data === "guest") !== (row.grant !== null)) return null;
  if (role.data !== "guest") return { kind: "role", role: role.data };
  const grant = grantSpec.safeParse(row.grant);
  if (!grant.success) return null;
  // Un recurso que ya no existe o de otro workspace: aceptar lo rechazaría.
  if ((await resolveGrantTarget(tx, grant.data)) !== row.workspaceId) return null;
  const { resourceType, resourceId, level } = grant.data;
  const [resource] =
    resourceType === "project"
      ? await tx.select({ name: projects.name }).from(projects).where(eq(projects.id, resourceId))
      : await tx
          .select({
            name: sql<string | null>`CASE WHEN ${tasks.deletedAt} IS NULL THEN ${tasks.title} END`,
          })
          .from(tasks)
          .where(eq(tasks.id, resourceId));
  return resource === undefined
    ? null
    : { kind: "guest", resourceType, level, name: resource.name };
}
