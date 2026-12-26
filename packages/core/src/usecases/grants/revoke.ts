// Revocar el grant de un guest sobre un proyecto o una tarea (PRD §6.4, FLUJO §17): owner y admin, con
// sesión. Cancela también sus invitaciones pendientes a ese mismo recurso, o un enlace anterior se lo
// devolvería. Sigue siendo guest del workspace, con los demás grants que tenga; el worker le cierra las
// suscripciones que dependían de este (TRD §8).
import { and, eq, sql } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { lockWorkspaceForWrite } from "../../auth/resolve";
import { invitation, user } from "../../db/schema/auth";
import { grants } from "../../db/schema/grants";
import { NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { authorizeAccess, visibleTarget } from "../../grants/target";
import { lockInvitee } from "../../invitations/lock";
import { uuidOrNull } from "../../schemas/id";
import { writeUseCase } from "../define";

export const revokeGrant = writeUseCase(
  "grants.revoke",
  async (
    { tx, emit },
    input: { actor: Actor; resourceType: string; resourceId: string; userId: string },
  ) => {
    const target = await visibleTarget(tx, input.actor, input);
    const { workspaceId, resourceType, resourceId } = target;
    await lockWorkspaceForWrite(tx, workspaceId, "manage");
    await authorizeAccess(tx, input.actor, target);
    const userId = uuidOrNull(input.userId);
    if (userId === null) throw new NotFound("grant");
    const [account] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId));
    if (account === undefined) throw new NotFound("grant");
    // Mismo candado que invitar y aceptar: una aceptación en curso termina antes.
    await lockInvitee(tx, workspaceId, account.email);
    const revoked = await tx
      .delete(grants)
      .where(
        and(
          eq(grants.workspaceId, workspaceId),
          eq(grants.userId, userId),
          eq(grants.resourceType, resourceType),
          eq(grants.resourceId, resourceId),
        ),
      )
      .returning({ id: grants.id });
    if (revoked.length === 0) throw new NotFound("grant");
    const actor = eventActor(input.actor);
    await emit({
      type: "grant.revoked",
      workspaceId,
      actor,
      payload: { userId, resourceType, resourceId },
    });
    const canceled = await tx
      .update(invitation)
      .set({ status: "canceled" })
      .where(
        and(
          eq(invitation.organizationId, workspaceId),
          eq(invitation.email, account.email.toLowerCase()),
          eq(invitation.status, "pending"),
          sql`lower(${invitation.grant}->>'resourceId') = ${resourceId}`,
          sql`${invitation.grant}->>'resourceType' = ${resourceType}`,
        ),
      )
      .returning({ id: invitation.id });
    for (const row of canceled) {
      await emit({
        type: "invitation.canceled",
        workspaceId,
        actor,
        payload: { invitationId: row.id },
      });
    }
    return { userId, workspaceId };
  },
);
