// Crear una regla en un proyecto (PRD §13): owner y admin. Actuará con los permisos de quien la crea.
import { count, eq } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { manageRulesOf, parseName, parseRule, type RuleInput } from "../../automations/rules";
import { firstRun } from "../../automations/schedule";
import { automations } from "../../db/schema/automations";
import { Conflict, Forbidden } from "../../errors";
import { eventActor } from "../../events/actor";
import { AUTOMATIONS_PER_PROJECT } from "../../schemas/automation";
import { writeUseCase } from "../define";

export const createAutomation = writeUseCase(
  "automations.create",
  async (
    { tx, emit },
    input: { actor: Actor; projectId: string; name: string; rule: RuleInput },
  ): Promise<{ automationId: string }> => {
    const { actor } = input;
    // Una regla no crea reglas, y el sistema no tiene permisos que prestarle.
    if (actor.via !== "session") throw new Forbidden("project", "automation.manage");
    const project = await manageRulesOf(tx, actor, input.projectId);
    const name = parseName(input.name);
    const rule = await parseRule(tx, project, input.rule);
    const [there] = await tx
      .select({ n: count() })
      .from(automations)
      .where(eq(automations.projectId, project.projectId));
    if (there!.n >= AUTOMATIONS_PER_PROJECT) throw new Conflict("automations_limit");
    const [row] = await tx
      .insert(automations)
      .values({
        workspaceId: project.workspaceId,
        projectId: project.projectId,
        name,
        rule,
        createdBy: actor.userId,
        nextAt: await firstRun(tx, rule, actor.userId),
      })
      .returning({ id: automations.id });
    const automationId = row!.id;
    await emit({
      type: "automation.created",
      workspaceId: project.workspaceId,
      projectId: project.projectId,
      actor: eventActor(actor),
      payload: { automationId, name },
    });
    return { automationId };
  },
);
