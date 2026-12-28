import type { UseCaseExample } from "../../../test/events";
import { session } from "../../../test/invitations";
import { recurrences } from "../../db/schema/recurrences";
import { moveTask } from "../tasks/move";
import type { runRecurrence } from "./run";
import { setRecurrence } from "./set";

export const example: UseCaseExample<Parameters<typeof runRecurrence>[1]> = {
  input: async (world, db) => {
    const actor = session(world.people.member);
    const taskId = world.work.tasks.portada.id;
    await setRecurrence(db, { actor, taskId, rrule: "FREQ=DAILY", mode: "done" });
    await moveTask(db, { actor, taskId, columnId: world.work.boards.tablero.columns.done });
    const [row] = await db.select({ id: recurrences.id }).from(recurrences);
    return { recurrenceId: row!.id };
  },
  emits: ["task.created", "task.recurred"],
};
