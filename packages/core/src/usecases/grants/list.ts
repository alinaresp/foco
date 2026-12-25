// Quién tiene acceso como guest a un proyecto o una tarea (PRD §6.4, FLUJO §17): los que tienen un
// grant sobre él, los que en una tarea llegan por su proyecto o por su tarea padre (eso no se revoca
// desde aquí) y las invitaciones pendientes. Solo owner y admin, con sesión.
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import type { GrantLevel } from "../../auth/roles";
import { invitation, member, user } from "../../db/schema/auth";
import { grants } from "../../db/schema/grants";
import { authorizeAccess, visibleTarget } from "../../grants/target";
import { grantSpec } from "../../schemas/invitation";
import type { PersonBasic } from "../members/list";
import { readUseCase } from "../define";

export interface AccessPerson extends PersonBasic {
  email: string;
  level: GrantLevel;
  /** De dónde le viene: solo `direct` se revoca en este recurso. */
  via: "direct" | "parent" | "project";
}

export interface AccessList {
  workspaceId: string;
  /** Se puede dar acceso; si no (archivado o en la papelera), solo ver y revocar. */
  open: boolean;
  people: AccessPerson[];
  invitations: { invitationId: string; email: string; level: GrantLevel; expired: boolean }[];
}

export const listAccess = readUseCase(
  "grants.list",
  async (
    tx,
    input: { actor: Actor; resourceType: string; resourceId: string },
  ): Promise<AccessList> => {
    const target = await visibleTarget(tx, input.actor, input);
    const { workspaceId, resourceType, resourceId, projectId, parentTaskId } = target;
    await authorizeAccess(tx, input.actor, workspaceId);
    const on = (type: string, id: string) =>
      and(eq(grants.resourceType, type), eq(grants.resourceId, id));
    const rows = await tx
      .select({
        userId: user.id,
        name: user.name,
        handle: user.handle,
        image: user.image,
        email: user.email,
        level: grants.level,
        on: grants.resourceId,
      })
      .from(grants)
      .innerJoin(user, eq(user.id, grants.userId))
      .innerJoin(
        member,
        and(eq(member.userId, grants.userId), eq(member.organizationId, grants.workspaceId)),
      )
      .where(
        and(
          eq(grants.workspaceId, workspaceId),
          eq(member.role, "guest"),
          or(
            on(resourceType, resourceId),
            resourceType === "task" ? on("project", projectId) : undefined,
            parentTaskId === null ? undefined : on("task", parentTaskId),
          ),
        ),
      )
      .orderBy(asc(user.handle));
    const pending = await tx
      .select({
        invitationId: invitation.id,
        email: invitation.email,
        grant: invitation.grant,
        expired: sql<boolean>`${invitation.expiresAt} <= now()`,
      })
      .from(invitation)
      .where(and(eq(invitation.organizationId, workspaceId), eq(invitation.status, "pending")))
      .orderBy(asc(invitation.createdAt));
    return {
      workspaceId,
      open: target.open,
      people: rows.map(({ on: grantedOn, ...row }) => ({
        ...row,
        level: row.level as GrantLevel,
        via:
          grantedOn === resourceId ? "direct" : grantedOn === parentTaskId ? "parent" : "project",
      })),
      invitations: pending.flatMap(({ grant, ...row }) => {
        const spec = grantSpec.safeParse(grant);
        return spec.success &&
          spec.data.resourceType === resourceType &&
          spec.data.resourceId === resourceId
          ? [{ ...row, level: spec.data.level }]
          : [];
      }),
    };
  },
);
