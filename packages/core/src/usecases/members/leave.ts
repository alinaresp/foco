// Salir de un workspace (PRD §6.3, DP-34): cualquiera menos el owner, con sesión. Deja lo mismo que si le
// quitaran, con el mismo evento: el actor es la propia persona.
import { type Actor, authorize } from "../../auth/can";
import { lockWorkspaceForWrite } from "../../auth/resolve";
import { Forbidden } from "../../errors";
import { endMembership } from "../../members/end";
import { writeUseCase } from "../define";

export const leaveWorkspace = writeUseCase(
  "members.leave",
  async (ctx, input: { actor: Actor; workspaceId: string }): Promise<void> => {
    const { actor } = input;
    // Bloqueado antes de autorizar: una transferencia a la vez no deja el workspace sin owner.
    const workspace = await lockWorkspaceForWrite(ctx.tx, input.workspaceId, "manage");
    await authorize(ctx.tx, actor, "workspace.leave", workspace);
    if (actor.via !== "session") throw new Forbidden("workspace", "workspace.leave");
    const { workspaceId } = workspace;
    await endMembership(ctx, { actor, workspaceId, userId: actor.userId });
  },
);
