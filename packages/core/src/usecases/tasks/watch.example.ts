import type { UseCaseExample } from "../../../test/events";
import type { setWatching } from "./watch";

export const example: UseCaseExample<Parameters<typeof setWatching>[1]> = {
  input: (world) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: world.workspaces.foc },
    taskId: world.work.tasks.portada.id,
    watching: true,
  }),
  emits: ["task.watching_changed"],
};
