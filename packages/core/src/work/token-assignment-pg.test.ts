// race.unassigned-while-writing (Postgres real): un token que ya había pasado el permiso y espera el turno
// de la tarea no la cambia si, mientras, se la quitan a su cuenta.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createWorld, type World } from "../../test/fixtures/world";
import { token } from "../../test/invitations";
import { createPgTestDb, waitForBlockedBy } from "../../test/pg";
import { events } from "../db/schema/events";
import { taskAssignees, tasks } from "../db/schema/work";
import { Forbidden } from "../errors";
import { updateTask } from "../usecases/tasks/update";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
let world: World;
beforeAll(async () => {
  db = await createPgTestDb({ max: 6 });
  world = await createWorld(db);
});
afterAll(() => db.close());

test("race.unassigned-while-writing: el cambio que esperaba se rechaza y no deja evento", async () => {
  const taskId = world.work.tasks.portada.id;
  const userId = world.people.member;
  await db.insert(taskAssignees).values({ taskId, userId });

  // La segunda ya pasó el permiso y espera la tarea cuando se confirma que ya no es suya.
  let late: Promise<unknown> = Promise.resolve();
  await db.transaction(async (tx) => {
    await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
    await tx.delete(taskAssignees).where(eq(taskAssignees.taskId, taskId));
    late = updateTask(db, { actor: token(userId), taskId, changes: { title: "Tarde" } });
    late.catch(() => {});
    await waitForBlockedBy(db, tx);
  });

  const error = await late.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(Forbidden);
  expect((error as Forbidden).reason).toBe("task_not_assigned");
  const [row] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  expect(row!.title).toBe("Portada");
  expect(await db.select().from(events).where(eq(events.taskId, taskId))).toEqual([]);
});
