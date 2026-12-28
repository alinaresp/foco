// Reglas de automatización para los tests, insertadas directamente: así se guarda también lo que el
// caso de uso rechazaría.
import { desc, eq } from "drizzle-orm";
import { automations } from "../src/db/schema/automations";
import { events } from "../src/db/schema/events";
import { projects } from "../src/db/schema/work";
import type { AutomationRule } from "../src/schemas/automation";
import type { TestDb } from "./db";

export async function addAutomation(
  db: TestDb,
  input: { projectId: string; createdBy: string | null; rule: unknown; name?: string },
): Promise<string> {
  const { projectId, createdBy, rule, name = "Regla" } = input;
  const [project] = await db
    .select({ workspaceId: projects.workspaceId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const [row] = await db
    .insert(automations)
    .values({
      workspaceId: project!.workspaceId,
      projectId,
      name,
      rule: rule as AutomationRule,
      createdBy,
    })
    .returning({ id: automations.id });
  return row!.id;
}

export async function automationState(db: TestDb, automationId: string) {
  const [row] = await db
    .select({ enabled: automations.enabled, paused: automations.paused })
    .from(automations)
    .where(eq(automations.id, automationId));
  return row!;
}

/** El último evento de un tipo. */
export async function lastEvent(db: TestDb, type: string): Promise<string> {
  const [row] = await db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.type, type))
    .orderBy(desc(events.seq))
    .limit(1);
  return row!.id;
}
