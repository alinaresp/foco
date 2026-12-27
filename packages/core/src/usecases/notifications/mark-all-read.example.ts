import type { UseCaseExample } from "../../../test/events";
import { mentioned } from "../../../test/notifications";
import type { markAllNotificationsRead } from "./mark-all-read";

export const example: UseCaseExample<Parameters<typeof markAllNotificationsRead>[1]> = {
  input: async (world, db) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: null },
    upTo: await mentioned(db, world, "member"),
  }),
  emits: ["notification.read"],
};
