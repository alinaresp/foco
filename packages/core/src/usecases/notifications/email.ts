// Qué email mandar por un aviso, decidido al enviarlo y no al crearlo (PRD §11, FLUJO §19): `null` si
// la cuenta no quiere ese tipo, si ya lo leyó o si ya no puede ver de qué trata
// (notifications.access-rechecked-on-send). Lo pide el worker, sin nadie detrás.
import { eq } from "drizzle-orm";
import { user } from "../../db/schema/auth";
import { notifications } from "../../db/schema/notifications";
import { emailPreferences } from "../../notifications/preferences";
import { type NotificationView, notificationViews } from "../../notifications/views";
import { readUseCase } from "../define";

export interface NotificationEmail extends Pick<
  NotificationView,
  "notificationId" | "kind" | "actorName" | "client" | "resource" | "columnName"
> {
  to: string;
}

export const notificationEmail = readUseCase(
  "notifications.email",
  async (tx, input: { notificationId: string }): Promise<NotificationEmail | null> => {
    const [row] = await tx
      .select({
        userId: notifications.userId,
        kind: notifications.kind,
        readAt: notifications.readAt,
        to: user.email,
      })
      .from(notifications)
      .innerJoin(user, eq(user.id, notifications.userId))
      .where(eq(notifications.id, input.notificationId));
    if (row === undefined || row.readAt !== null) return null;
    if (!(await emailPreferences(tx, row.userId))[row.kind]) return null;
    const [view] = await notificationViews(tx, row.userId, {
      where: eq(notifications.id, input.notificationId),
      limit: 1,
    });
    if (view === undefined) return null;
    const { notificationId, kind, actorName, client, resource, columnName } = view;
    return { to: row.to, notificationId, kind, actorName, client, resource, columnName };
  },
);
