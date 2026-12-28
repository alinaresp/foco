import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addAutomation, lastEvent } from "../../../test/automations";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { automations } from "../../db/schema/automations";
import { deleteColumn } from "../columns/delete";
import { moveTask } from "../tasks/move";
import { updateTask } from "../tasks/update";
import { dueAutomations } from "./due";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("las activas de su proyecto con ese disparador, en orden; otros eventos, ninguna", async () => {
  const actor = session(world.people.owner);
  const { portada } = world.work.tasks;
  const { columns } = world.work.boards.tablero;
  const add = (trigger: object, projectId: string = world.resources.project) =>
    addAutomation(db, {
      projectId,
      createdBy: world.people.owner,
      rule: { trigger, conditions: [], actions: [{ type: "comment", template: "Hola" }] },
    });
  const changed = { type: "column_changed", to: null };
  const first = await add(changed);
  const second = await add(changed);
  const off = await add(changed);
  await db.update(automations).set({ enabled: false }).where(eq(automations.id, off));
  await add({ type: "task_created" });
  await add(changed, world.spare.focProject);

  await moveTask(db, { actor, taskId: portada.id, columnId: columns.active });
  const due = async (type: string) => dueAutomations(db, { eventId: await lastEvent(db, type) });
  expect(await due("task.moved")).toEqual([first, second]);
  await updateTask(db, { actor, taskId: portada.id, changes: { title: "Otra" } });
  expect(await due("task.updated")).toEqual([]);
  expect(await dueAutomations(db, { eventId: crypto.randomUUID() })).toEqual([]);
  // Recolocarla en su columna, tampoco.
  await moveTask(db, { actor, taskId: portada.id, columnId: columns.active, afterTaskId: null });
  expect(await due("task.moved")).toEqual([]);
  // Las que recoloca el borrado de una columna pueden ser cientos.
  await deleteColumn(db, { actor, columnId: columns.active, targetColumnId: columns.done });
  expect(await due("task.moved")).toEqual([]);
});
