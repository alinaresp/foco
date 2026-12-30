// Quitar a alguien del workspace (PRD §6.3): owner y admin, con sesión.
import { type Actor, authorize } from "../../auth/can";
import { lockWorkspaceForWrite } from "../../auth/resolve";
import { Forbidden } from "../../errors";
import { endMembership } from "../../members/end";
import { writeUseCase } from "../define";

export const removeMember = writeUseCase(
  "members.remove",
  async (ctx, input: { actor: Actor; workspaceId: string; userId: string }) => {
    const { actor, userId } = input;
    const workspace = await lockWorkspaceForWrite(ctx.tx, input.workspaceId, "manage");
    await authorize(ctx.tx, actor, "members.manage", workspace);
    if (actor.via !== "session") throw new Forbidden("workspace", "members.manage");
    return endMembership(ctx, { actor, workspaceId: workspace.workspaceId, userId });
  },
);
