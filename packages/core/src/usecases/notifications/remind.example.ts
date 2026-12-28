import { eq } from "drizzle-orm";
import type { UseCaseExample } from "../../../test/events";
import { taskAssignees, tasks } from "../../db/schema/work";
import type { remindDue } from "./remind";

export const example: UseCaseExample<Parameters<typeof remindDue>[1]> = {
  input: async (world, db) => {
    const taskId = world.work.tasks.portada.id;
    await db.update(tasks).set({ dueDate: "2026-01-06" }).where(eq(tasks.id, taskId));
    await db
      .insert(taskAssignees)
      .values({ taskId, userId: world.people.member })
      .onConflictDoNothing();
    return { taskId, now: Temporal.Instant.from("2026-01-05T15:00:00Z") };
  },
  emits: ["task.due_soon"],
};
