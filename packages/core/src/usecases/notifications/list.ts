// Los avisos de la cuenta (FLUJO §19), los últimos primero y por páginas: solo los de lo que puede ver
// hoy. Son de la cuenta: con un token salen las de todos los workspaces que alcanza (DP-41), y hace falta
// `read`.
import { and, eq, lt } from "drizzle-orm";
import { type Actor, onlyWorkspaceOf } from "../../auth/can";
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
    if (actor.via === "system") throw new Forbidden("account", "notifications.read");
    if (actor.via === "token" && !actor.scopes.includes("read"))
      throw new Forbidden("account", "notifications.read");
    const asked = input.before ?? null;
    const before = asked === null ? null : uuidOrNull(asked);
    if (asked !== null && before === null) throw new Invalid("cursor_invalid", ["before"]);
    const only = onlyWorkspaceOf(actor);
    const found = await notificationViews(tx, actor.userId, {
      where: and(
        before === null ? undefined : lt(notifications.id, before),
        only === null ? undefined : eq(notifications.workspaceId, only),
      ),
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
