// Cuántos avisos sin leer tiene la cuenta, para la campana: los mismos que enseña la lista, contados
// hasta `MAX_UNREAD`.
import { isNull } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { notifications } from "../../db/schema/notifications";
import { Forbidden } from "../../errors";
import { MAX_UNREAD } from "../../notifications/values";
import { notificationViews } from "../../notifications/views";
import { readUseCase } from "../define";

export const unreadNotifications = readUseCase(
  "notifications.unread",
  async (tx, input: { actor: Actor }): Promise<number> => {
    const { actor } = input;
    if (actor.via !== "session") throw new Forbidden("account", "notifications.read");
    const unread = await notificationViews(tx, actor.userId, {
      where: isNull(notifications.readAt),
      limit: MAX_UNREAD,
    });
    return unread.length;
  },
);
