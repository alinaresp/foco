// Dar y quitar el acceso a un proyecto en los tests de la bitácora.
import { and, eq } from "drizzle-orm";
import { grants } from "../src/db/schema/grants";
import type { TestDb } from "./db";
import type { World, WorldPerson } from "./fixtures/world";

export async function shareResource(
  db: TestDb,
  world: World,
  { who, projectId, revoke = false }: { who: WorldPerson; projectId: string; revoke?: boolean },
): Promise<void> {
  const userId = world.people[who];
  if (revoke) {
    await db.delete(grants).where(and(eq(grants.userId, userId), eq(grants.resourceId, projectId)));
    return;
  }
  await db.insert(grants).values({
    userId,
    workspaceId: world.workspaces.foc,
    resourceType: "project",
    resourceId: projectId,
    level: "view",
    grantedBy: world.people.owner,
  });
}
