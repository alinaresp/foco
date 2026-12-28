import type { UseCaseExample } from "../../../test/events";
import { session } from "../../../test/invitations";
import type { setRecurrence } from "./set";

export const example: UseCaseExample<Parameters<typeof setRecurrence>[1]> = {
  input: (world) => ({
    actor: session(world.people.member),
    taskId: world.work.tasks.portada.id,
    rrule: "FREQ=WEEKLY",
    mode: "done",
  }),
  emits: ["task.recurrence_set"],
};
