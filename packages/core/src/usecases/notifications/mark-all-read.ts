// Marcar leídos todos los avisos hasta el último que se vio: el que llegue mientras tanto sigue sin leer.
import { and, eq, isNull, lte, sql } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { notifications } from "../../db/schema/notifications";
import { Forbidden, Invalid } from "../../errors";
import { eventActor } from "../../events/actor";
import { uuidOrNull } from "../../schemas/id";
import { NothingChanged, writeUseCase } from "../define";

export const markAllNotificationsRead = writeUseCase(
  "notifications.markAllRead",
  async ({ tx, emit }, input: { actor: Actor; upTo: string }): Promise<void> => {
    const { actor } = input;
    if (actor.via !== "session") throw new Forbidden("account", "notifications.write");
    const upTo = uuidOrNull(input.upTo);
    if (upTo === null) throw new Invalid("cursor_invalid", ["upTo"]);
    const read = await tx
      .update(notifications)
      .set({ readAt: sql`now()` })
      .where(
        and(
          eq(notifications.userId, actor.userId),
          isNull(notifications.readAt),
          // Los ids siguen el orden en que se crearon (uuidv7).
          lte(notifications.id, upTo),
        ),
      )
      .returning({ id: notifications.id });
    if (read.length === 0) throw new NothingChanged(undefined);
    await emit({
      type: "notification.read",
      workspaceId: null,
      actor: eventActor(actor),
      payload: { userId: actor.userId },
    });
  },
);
