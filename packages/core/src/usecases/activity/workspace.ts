// La bitácora de un workspace (PRD §15): la ven owner, admin y member; para un guest no existe.
import { type Activity, activityOf } from "../../activity/views";
import { type Actor, authorize } from "../../auth/can";
import { resolveWorkspace } from "../../auth/resolve";
import { readUseCase } from "../define";

export const workspaceActivity = readUseCase(
  "activity.workspace",
  async (
    tx,
    input: { actor: Actor; workspaceId: string; before?: string | null },
  ): Promise<Activity> => {
    const workspace = await resolveWorkspace(tx, input.workspaceId);
    await authorize(tx, input.actor, "workspace.activity", workspace);
    return activityOf(tx, input.actor, workspace, input.before ?? null);
  },
);
