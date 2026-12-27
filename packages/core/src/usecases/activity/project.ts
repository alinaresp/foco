// La bitácora de un proyecto (PRD §15): quien lo puede leer hoy. De sus tareas, solo las que siguen y
// quien mira puede leer.
import { type Activity, activityOf } from "../../activity/views";
import { type Actor, authorize } from "../../auth/can";
import { resolveProject } from "../../work/resolve";
import { readUseCase } from "../define";

export const projectActivity = readUseCase(
  "activity.project",
  async (
    tx,
    input: { actor: Actor; projectId: string; before?: string | null },
  ): Promise<Activity> => {
    const { workspaceId, projectId, kind } = await resolveProject(tx, input.projectId);
    await authorize(tx, input.actor, "project.read", { kind, workspaceId, projectId });
    return activityOf(tx, input.actor, { kind, workspaceId, projectId }, input.before ?? null);
  },
);
