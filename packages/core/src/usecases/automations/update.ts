// Cambiar una regla, pararla o volver a activarla: owner y admin. Sigue actuando con los permisos de
// quien la creó, así que no se activa la de alguien que ya no puede hacer nada en el proyecto.
import { eq } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import type { Actor } from "../../auth/can";
import {
  creatorCanAct,
  manageRule,
  parseName,
  parseRule,
  type RuleInput,
} from "../../automations/rules";
import { firstRun, NO_RUN } from "../../automations/schedule";
import { automations } from "../../db/schema/automations";
import { Conflict } from "../../errors";
import { eventActor } from "../../events/actor";
import { NothingChanged, writeUseCase } from "../define";

export const updateAutomation = writeUseCase(
  "automations.update",
  async (
    { tx, emit },
    input: {
      actor: Actor;
      automationId: string;
      name?: string;
      rule?: RuleInput;
      enabled?: boolean;
    },
  ): Promise<{ changed: boolean }> => {
    const { project, automation } = await manageRule(tx, input.actor, input.automationId);
    const name = input.name === undefined ? automation.name : parseName(input.name);
    const rule =
      input.rule === undefined ? automation.rule : await parseRule(tx, project, input.rule);
    const enabled = input.enabled ?? automation.enabled;
    if (enabled && !automation.enabled && !(await creatorCanAct(tx, project, automation))) {
      throw new Conflict("automation_creator_without_access");
    }
    // Pararla a mano o activarla deja atrás la pausa.
    const paused = input.enabled === undefined ? automation.paused : false;
    if (
      name === automation.name &&
      enabled === automation.enabled &&
      paused === automation.paused &&
      isDeepStrictEqual(rule, automation.rule)
    ) {
      throw new NothingChanged({ changed: false });
    }
    // Cambiar solo el nombre no se salta la vez que le tocaba.
    const restarted = !isDeepStrictEqual(rule, automation.rule) || enabled !== automation.enabled;
    const nextAt = restarted
      ? enabled
        ? await firstRun(tx, rule, automation.createdBy)
        : NO_RUN
      : {};
    await tx
      .update(automations)
      .set({ name, rule, enabled, paused, ...nextAt })
      .where(eq(automations.id, automation.automationId));
    await emit({
      type: "automation.updated",
      workspaceId: project.workspaceId,
      projectId: project.projectId,
      actor: eventActor(input.actor),
      payload: { automationId: automation.automationId, name, enabled },
    });
    return { changed: true };
  },
);
