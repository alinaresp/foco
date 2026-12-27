// Las reglas de un workspace, por proyecto: owner y admin. Las de un proyecto archivado no se ejecutan ni
// se cambian, y no salen.
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { type Actor, authorize } from "../../auth/can";
import { resolveWorkspace } from "../../auth/resolve";
import { automationFields } from "../../automations/rules";
import { user } from "../../db/schema/auth";
import { automations } from "../../db/schema/automations";
import { projects } from "../../db/schema/work";
import { type AutomationRule, automationRule } from "../../schemas/automation";
import { readUseCase } from "../define";

export interface Automation {
  automationId: string;
  projectId: string;
  projectName: string;
  name: string;
  /** `null` si lo guardado ya no se entiende: no se ejecuta, y solo se puede rehacer o borrar. */
  rule: AutomationRule | null;
  enabled: boolean;
  /** Se paró sola porque quien la creó perdió el permiso. */
  paused: boolean;
  /** `null` si la cuenta ya no existe. */
  creatorName: string | null;
}

export const listAutomations = readUseCase(
  "automations.list",
  async (
    tx,
    input: { actor: Actor; workspaceId: string },
  ): Promise<{ automations: Automation[] }> => {
    const workspace = await resolveWorkspace(tx, input.workspaceId);
    await authorize(tx, input.actor, "automation.manage", workspace);
    const rows = await tx
      .select({ ...automationFields, projectName: projects.name, creatorName: user.name })
      .from(automations)
      .innerJoin(projects, eq(projects.id, automations.projectId))
      .leftJoin(user, eq(user.id, automations.createdBy))
      .where(and(eq(automations.workspaceId, workspace.workspaceId), isNull(projects.archivedAt)))
      .orderBy(asc(sql`lower(${projects.name})`), asc(projects.id), asc(automations.id));
    return {
      automations: rows.map(({ createdBy: _, rule, ...row }) => ({
        ...row,
        rule: automationRule.safeParse(rule).data ?? null,
      })),
    };
  },
);
