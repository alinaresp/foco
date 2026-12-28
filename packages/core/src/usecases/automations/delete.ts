// Borrar una regla: owner y admin. Lo que ya hizo se queda.
import { eq } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { manageRule } from "../../automations/rules";
import { automations } from "../../db/schema/automations";
import { eventActor } from "../../events/actor";
import { writeUseCase } from "../define";

export const deleteAutomation = writeUseCase(
  "automations.delete",
  async ({ tx, emit }, input: { actor: Actor; automationId: string }): Promise<void> => {
    const { project, automation } = await manageRule(tx, input.actor, input.automationId);
    const { automationId, name } = automation;
    await tx.delete(automations).where(eq(automations.id, automationId));
    await emit({
      type: "automation.deleted",
      workspaceId: project.workspaceId,
      projectId: project.projectId,
      actor: eventActor(input.actor),
      payload: { automationId, name },
    });
  },
);
