import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { expectEmits } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { taskDependencies } from "../../db/schema/dependencies";
import { Forbidden, NotFound } from "../../errors";
import { purgeTask } from "../tasks/purge";
import { trashTask } from "../tasks/trash";
import { addDependency } from "./add";
import { removeDependency } from "./remove";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const stored = async () => (await db.select().from(taskDependencies)).length;

test("se quita desde cualquiera de las dos tareas, pudiendo escribir en ambas", async () => {
  const { portada, texto, nomina } = world.work.tasks;
  const actor = session(world.people.member);
  const add = (otherTaskId: string) =>
    addDependency(db, { actor, taskId: portada.id, otherTaskId, relation: "blocks" });
  await add(texto.id);
  await add(nomina.id);
  const guest = session(world.people.guestEdit);
  const view = session(world.people.guestView);
  await expect(
    removeDependency(db, { actor: guest, taskId: portada.id, otherTaskId: nomina.id }),
  ).rejects.toThrow(NotFound);
  await expect(
    removeDependency(db, { actor: view, taskId: portada.id, otherTaskId: texto.id }),
  ).rejects.toThrow(Forbidden);
  const input = { actor, taskId: texto.id, otherTaskId: portada.id };
  await expectEmits(db, removeDependency, input, [
    "task.dependency_removed",
    "task.dependency_removed",
  ]);
  expect(await stored()).toBe(1);
  await expect(removeDependency(db, input)).rejects.toThrow(NotFound);
});

test("eliminar para siempre una tarea se lleva las suyas", async () => {
  const { nomina } = world.work.tasks;
  const actor = session(world.people.owner);
  expect(await stored()).toBe(1);
  const { trashedAt } = await trashTask(db, { actor, taskId: nomina.id });
  await purgeTask(db, { actor, taskId: nomina.id, trashedAt: trashedAt! });
  expect(await stored()).toBe(0);
});
