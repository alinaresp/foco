// Dos reglas que pasan por las mismas columnas en orden contrario, a la vez y sobre dos tareas (Postgres
// real): ninguna se queda esperando a la otra en círculo.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { addAutomation, lastEvent } from "../../../test/automations";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { createPgTestDb, waitForBackend } from "../../../test/pg";
import type { TestDb } from "../../../test/db";
import { moveTask } from "../tasks/move";
import { runAutomation } from "./run";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
let world: World;
beforeAll(async () => {
  db = await createPgTestDb({ max: 6 });
  world = await createWorld(db);
});
afterAll(() => db.close());

test("race.rules-cross-columns: las dos acaban", async () => {
  // Las ayudas solo usan consultas, iguales en las dos bases.
  const any = db as unknown as TestDb;
  const { columns } = world.work.boards.tablero;
  const { portada, texto } = world.work.tasks;
  const rule = (first: string, second: string) =>
    addAutomation(any, {
      projectId: world.resources.project,
      createdBy: world.people.owner,
      rule: {
        trigger: { type: "column_changed", to: null },
        conditions: [],
        actions: [first, second].map((columnId) => ({ type: "move", to: { columnId } })),
      },
    });
  const rules = [
    await rule(columns.done, columns.closed),
    await rule(columns.closed, columns.done),
  ];
  const runs: { automationId: string; eventId: string }[] = [];
  for (const [at, task] of [portada, texto].entries()) {
    const actor = session(world.people.owner);
    await moveTask(db, { actor, taskId: task.id, columnId: columns.not_started });
    await moveTask(db, { actor, taskId: task.id, columnId: columns.active });
    runs.push({ automationId: rules[at]!, eventId: await lastEvent(any, "task.moved") });
  }
  // Una pausa en cada movimiento: la segunda llega siempre con la primera a medias.
  await db.execute(sql`CREATE FUNCTION test_slow_move() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$`);
  await db.execute(sql`CREATE TRIGGER test_slow_move BEFORE UPDATE ON tasks
    FOR EACH ROW EXECUTE FUNCTION test_slow_move()`);
  const one = runAutomation(db, runs[0]!);
  await waitForBackend(db, "PgSleep");
  const two = runAutomation(db, runs[1]!);
  expect(await Promise.all([one, two])).toEqual([{ outcome: "done" }, { outcome: "done" }]);
});
