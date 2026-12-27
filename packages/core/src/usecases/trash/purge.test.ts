// trash.purge-after-30-days: lo que lleva 30 días en la papelera se elimina solo, y nada más.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { events } from "../../db/schema/events";
import { tasks } from "../../db/schema/work";
import { createTask } from "../tasks/create";
import { purgeTrash } from "./purge";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const actor = () => session(world.people.owner);
const add = async (title: string, parentId?: string) => {
  const { boardId } = world.work.boards.tablero;
  const extra = parentId === undefined ? {} : { parentId };
  return (await createTask(db, { actor: actor(), boardId, title, ...extra })).taskId;
};
/** Está en la papelera desde hace esos días. */
const age = (taskId: string, days: number) =>
  db
    .update(tasks)
    .set({ deletedAt: sql`now() - make_interval(days => ${days}) - interval '1 minute'` })
    .where(eq(tasks.id, taskId));
const left = async () =>
  (
    await db
      .select({ title: tasks.title })
      .from(tasks)
      .where(sql`${tasks.title} LIKE '·%'`)
  )
    .map(({ title }) => title)
    .toSorted();

test("las de 30 días, por tandas; una subtarea, con su padre o por su cuenta", async () => {
  await add("· viva");
  await age(await add("· de ayer"), 1);
  await age(await add("· de 29"), 29);
  await age(await add("· de 30"), 30);
  const parent = await add("· padre");
  const children = [await add("· con su padre", parent), await add("· antes que su padre", parent)];
  await age(children[0]!, 40);
  await age(children[1]!, 50);
  await age(parent, 40);
  const alive = await add("· padre vivo");
  await age(await add("· hija sola", alive), 31);
  const system = { actorId: null, client: "system" };

  expect(await expectEmits(db, purgeTrash, { batch: 2 }, ["task.purged", "task.purged"])).toBe(2);
  expect(await purgeTrash(db, { batch: 2 })).toBe(1);
  expect(await left()).toEqual(["· de 29", "· de ayer", "· padre vivo", "· viva"]);
  const purged = await db
    .select({ actorId: events.actorId, client: events.actorClient, payload: events.payload })
    .from(events)
    .where(eq(events.type, "task.purged"))
    .orderBy(events.seq);
  expect(purged).toEqual([
    { ...system, payload: { title: "· padre", parentId: null, subtasks: 2 } },
    { ...system, payload: { title: "· hija sola", parentId: alive, subtasks: 0 } },
    { ...system, payload: { title: "· de 30", parentId: null, subtasks: 0 } },
  ]);
  const before = await eventState(db);
  expect(await purgeTrash(db, { batch: 2 })).toBe(0);
  expect(await eventState(db)).toEqual(before);
});
