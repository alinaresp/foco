import type { UseCaseExample } from "../../../test/events";
import type { purgeTask } from "./purge";
import { trashTask } from "./trash";

export const example: UseCaseExample<Parameters<typeof purgeTask>[1]> = {
  input: async (world, db) => {
    const actor = {
      via: "session" as const,
      userId: world.people.owner,
      activeWorkspaceId: world.workspaces.foc,
    };
    const taskId = world.work.tasks.portada.id;
    const { trashedAt } = await trashTask(db, { actor, taskId });
    return { actor, taskId, trashedAt: trashedAt! };
  },
  // La del mundo está compartida con un guest: también pierde ese acceso.
  emits: ["task.purged", "grant.revoked"],
};
