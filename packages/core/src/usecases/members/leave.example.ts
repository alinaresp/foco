import type { UseCaseExample } from "../../../test/events";
import type { leaveWorkspace } from "./leave";

export const example: UseCaseExample<Parameters<typeof leaveWorkspace>[1]> = {
  input: (world) => ({
    actor: { via: "session", userId: world.people.member, activeWorkspaceId: world.workspaces.foc },
    workspaceId: world.workspaces.foc,
  }),
  emits: ["member.removed"],
};
