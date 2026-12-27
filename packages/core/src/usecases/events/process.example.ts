import { eq } from "drizzle-orm";
import type { UseCaseExample } from "../../../test/events";
import { events } from "../../db/schema/events";
import { createComment } from "../comments/create";
import type { processEvent } from "./process";

export const example: UseCaseExample<Parameters<typeof processEvent>[1]> = {
  input: async (world, db) => {
    await createComment(db, {
      actor: {
        via: "session",
        userId: world.people.member,
        activeWorkspaceId: world.workspaces.foc,
      },
      taskId: world.work.tasks.portada.id,
      bodyMd: "Hola, @admin",
    });
    const [event] = await db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.type, "comment.created"));
    return { eventId: event!.id };
  },
  emits: ["notification.created"],
};
