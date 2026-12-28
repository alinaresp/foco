import type { UseCaseExample } from "../../../test/events";
import { session } from "../../../test/invitations";
import type { clearRecurrence } from "./clear";
import { setRecurrence } from "./set";

export const example: UseCaseExample<Parameters<typeof clearRecurrence>[1]> = {
  input: async (world, db) => {
    const actor = session(world.people.member);
    const taskId = world.work.tasks.portada.id;
    await setRecurrence(db, { actor, taskId, rrule: "FREQ=DAILY", mode: "date" });
    return { actor, taskId };
  },
  emits: ["task.recurrence_cleared"],
};
