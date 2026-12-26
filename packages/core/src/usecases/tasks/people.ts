// Las personas a las que se puede asignar o mencionar en una tarea (`resource.people`, PRD §5.2, FLUJO
// §17): quien la lee y, de ellas, quien puede comentar, que es a quien se menciona. Nombre, handle y
// avatar, nunca el email. Un guest pregunta solo por lo que tiene compartido: lo demás no existe
// (can.guest-people-list-limited).
import { type Actor, authorize } from "../../auth/can";
import { taskReaders } from "../../comments/mentions";
import type { TaskPerson } from "../../work/people";
import { resolveTask } from "../../work/tasks";
import { readUseCase } from "../define";

export const taskPeople = readUseCase(
  "tasks.people",
  async (
    tx,
    input: { actor: Actor; taskId: string },
  ): Promise<(TaskPerson & { mentionable: boolean })[]> => {
    const task = await resolveTask(tx, input.taskId, undefined, input.actor);
    await authorize(tx, input.actor, "resource.people", task);
    const mentionable = new Set(
      (await taskReaders(tx, task, "comment")).map(({ userId }) => userId),
    );
    return (await taskReaders(tx, task)).map((person) => ({
      ...person,
      mentionable: mentionable.has(person.userId),
    }));
  },
);
