import type { UseCaseExample } from "../../../test/events";
import { mentioned } from "../../../test/notifications";
import type { markNotificationRead } from "./mark-read";

export const example: UseCaseExample<Parameters<typeof markNotificationRead>[1]> = {
  input: async (world, db) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: null },
    notificationId: await mentioned(db, world, "member"),
  }),
  emits: ["notification.read"],
};
