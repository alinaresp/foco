// Los avisos de la cuenta (FLUJO §19), los últimos primero y por páginas: solo los de lo que puede ver
// hoy. Solo la persona, con su sesión.
import { lt } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { notifications } from "../../db/schema/notifications";
import { Forbidden, Invalid } from "../../errors";
import { NOTIFICATIONS_PER_PAGE } from "../../notifications/values";
import { type NotificationView, notificationViews } from "../../notifications/views";
import { uuidOrNull } from "../../schemas/id";
import { accountCalendar } from "../../work/calendar";
import { readUseCase } from "../define";

export interface NotificationList {
  notifications: NotificationView[];
  /** Para pedir los anteriores; `null` si no hay más. */
  before: string | null;
  /** La de la cuenta, para las fechas. */
  timeZone: string;
}

export const listNotifications = readUseCase(
  "notifications.list",
  async (tx, input: { actor: Actor; before?: string | null }): Promise<NotificationList> => {
    const { actor } = input;
    if (actor.via !== "session") throw new Forbidden("account", "notifications.read");
    const asked = input.before ?? null;
    const before = asked === null ? null : uuidOrNull(asked);
    if (asked !== null && before === null) throw new Invalid("cursor_invalid", ["before"]);
    const found = await notificationViews(tx, actor.userId, {
      where: before === null ? undefined : lt(notifications.id, before),
      limit: NOTIFICATIONS_PER_PAGE + 1,
    });
    const page = found.slice(0, NOTIFICATIONS_PER_PAGE);
    const { timeZone } = await accountCalendar(tx, actor.userId);
    return {
      notifications: page,
      before: found.length > page.length ? page.at(-1)!.notificationId : null,
      timeZone,
    };
  },
);
