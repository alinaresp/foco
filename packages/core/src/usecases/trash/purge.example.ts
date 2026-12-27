import { eq, sql } from "drizzle-orm";
import type { UseCaseExample } from "../../../test/events";
import { tasks } from "../../db/schema/work";
import type { purgeTrash } from "./purge";

export const example: UseCaseExample<Parameters<typeof purgeTrash>[1]> = {
  input: async (world, db) => {
    await db
      .update(tasks)
      .set({ deletedAt: sql`now() - interval '31 days'` })
      .where(eq(tasks.id, world.work.tasks.nomina.id));
    return { batch: 10 };
  },
  emits: ["task.purged"],
};
