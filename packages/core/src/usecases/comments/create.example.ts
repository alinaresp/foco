import type { UseCaseExample } from "../../../test/events";
import type { createComment } from "./create";

export const example: UseCaseExample<Parameters<typeof createComment>[1]> = {
  input: (world) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: world.workspaces.foc },
    taskId: world.work.tasks.portada.id,
    bodyMd: "Hola, @admin",
  }),
  emits: ["comment.created"],
};
