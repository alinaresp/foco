import type { UseCaseExample } from "../../../test/events";
import type { updateNotificationSettings } from "./update-settings";

export const example: UseCaseExample<Parameters<typeof updateNotificationSettings>[1]> = {
  input: (world) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: null },
    changes: { reply: true },
  }),
  emits: ["notification.settings_changed"],
};
