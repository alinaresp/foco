import type { UseCaseExample } from "../../../test/events";
import type { revokeGrant } from "./revoke";

export const example: UseCaseExample<Parameters<typeof revokeGrant>[1]> = {
  input: (world) => ({
    actor: { via: "session", userId: world.people.admin, activeWorkspaceId: world.workspaces.foc },
    resourceType: "project",
    resourceId: world.resources.project,
    userId: world.people.guestView,
  }),
  emits: ["grant.revoked"],
};
