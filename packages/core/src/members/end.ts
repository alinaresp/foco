// Dejar de pertenecer a un workspace: lo mismo si le quitan que si se va. Se borran sus grants allí y se
// cancelan las invitaciones pendientes a su email y las que envió, en la misma transacción: ningún enlace
// anterior lo deshace, ni con otra cuenta suya, y si vuelve por otra invitación no recupera los antiguos.
import { and, eq } from "drizzle-orm";
import type { Actor } from "../auth/can";
import { member, user } from "../db/schema/auth";
import { grants } from "../db/schema/grants";
import { NotFound } from "../errors";
import { eventActor } from "../events/actor";
import { cancelPendingInvitations } from "../invitations/cancel";
import { lockInvitee } from "../invitations/lock";
import { uuidOrNull } from "../schemas/id";
import type { WriteContext } from "../usecases/define";
import { lockManagedMember } from "./target";

/** Con el workspace ya bloqueado y `actor` autorizado. Al owner no se le puede quitar (DP-11). */
export async function endMembership(
  ctx: WriteContext,
  input: { actor: Actor; workspaceId: string; userId: string },
): Promise<{ userId: string }> {
  const { tx, emit } = ctx;
  const { workspaceId } = input;
  const id = uuidOrNull(input.userId);
  if (id === null) throw new NotFound("member");
  const [account] = await tx.select({ email: user.email }).from(user).where(eq(user.id, id));
  if (account === undefined) throw new NotFound("member");
  // Mismo candado que invitar y aceptar: ninguna aceptación de esta persona queda a medias.
  await lockInvitee(tx, workspaceId, account.email);
  const { userId, role } = await lockManagedMember(tx, workspaceId, id);
  await tx
    .delete(grants)
    .where(and(eq(grants.workspaceId, workspaceId), eq(grants.userId, userId)));
  await tx
    .delete(member)
    .where(and(eq(member.organizationId, workspaceId), eq(member.userId, userId)));
  const actor = eventActor(input.actor);
  await cancelPendingInvitations(ctx, { workspaceId, actor, sentBy: userId, to: account.email });
  await emit({ type: "member.removed", workspaceId, actor, payload: { userId, role } });
  return { userId };
}
