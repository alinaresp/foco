// Marcar leído un aviso propio. El de otra cuenta, o de un workspace que el token no alcanza, no existe
// (notifications.markRead-foreign-returns-not-found).
import { and, eq, sql } from "drizzle-orm";
import { type Actor, onlyWorkspaceOf } from "../../auth/can";
import { notifications } from "../../db/schema/notifications";
import { Forbidden, NotFound } from "../../errors";
import { eventActor } from "../../events/actor";
import { uuidOrNull } from "../../schemas/id";
import { NothingChanged, writeUseCase } from "../define";

export const markNotificationRead = writeUseCase(
  "notifications.markRead",
  async ({ tx, emit }, input: { actor: Actor; notificationId: string }): Promise<void> => {
    const { actor } = input;
    if (actor.via === "system") throw new Forbidden("account", "notifications.write");
    if (actor.via === "token" && !actor.scopes.includes("write"))
      throw new Forbidden("account", "notifications.write");
    const id = uuidOrNull(input.notificationId);
    if (id === null) throw new NotFound("notification");
    const only = onlyWorkspaceOf(actor);
    const [found] = await tx
      .select({ readAt: notifications.readAt })
      .from(notifications)
      .where(
        and(
          eq(notifications.id, id),
          eq(notifications.userId, actor.userId),
          only === null ? undefined : eq(notifications.workspaceId, only),
        ),
      )
      .for("update");
    if (found === undefined) throw new NotFound("notification");
    if (found.readAt !== null) throw new NothingChanged(undefined);
    await tx
      .update(notifications)
      .set({ readAt: sql`now()` })
      .where(eq(notifications.id, id));
    await emit({
      type: "notification.read",
      workspaceId: null,
      actor: eventActor(actor),
      payload: { userId: actor.userId },
    });
  },
);
