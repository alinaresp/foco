import type { UseCaseExample } from "../../../test/events";
import type { createAttachment } from "./create";

export const example: UseCaseExample<Parameters<typeof createAttachment>[1]> = {
  input: (world) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: world.workspaces.foc },
    taskId: world.work.tasks.portada.id,
    file: {
      storageKey: "0190a000-0000-4000-8000-000000000001",
      name: "plano.png",
      contentType: "image/png",
      sizeBytes: 10,
    },
    quotaBytes: 100,
  }),
  emits: ["attachment.uploaded"],
};
