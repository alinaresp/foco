// recurrence.tick-creates-once con dos workers de verdad (Postgres real), y sin esperarse en círculo con quien
// cambia la tarea a la vez.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { createPgTestDb, waitForBackend } from "../../../test/pg";
import { recurrences } from "../../db/schema/recurrences";
import { tasks } from "../../db/schema/work";
import { moveTask } from "../tasks/move";
import { clearRecurrence } from "./clear";
import { runRecurrence } from "./run";
import { setRecurrence } from "./set";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
let world: World;
beforeAll(async () => {
  db = await createPgTestDb({ max: 6, sessionSql: "SET statement_timeout = '15s'" });
  world = await createWorld(db);
  // Crear una tarea tarda: quien llega después encuentra a la primera a medias.
  await db.execute(sql`CREATE FUNCTION test_slow_task() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(0.5); RETURN NEW; END $$`);
  await db.execute(sql`CREATE TRIGGER test_slow_task BEFORE INSERT ON tasks
    FOR EACH ROW EXECUTE FUNCTION test_slow_task()`);
});
afterAll(() => db.close());

test("recurrence.tick-creates-once: dos workers a la vez, una sola tarea", async () => {
  const actor = session(world.people.member);
  const { portada, texto } = world.work.tasks;
  const { done } = world.work.boards.tablero.columns;
  const start = async (taskId: string) => {
    await setRecurrence(db, { actor, taskId, rrule: "FREQ=DAILY", mode: "done" });
    await moveTask(db, { actor, taskId, columnId: done });
    const [row] = await db.select({ id: recurrences.id }).from(recurrences);
    return row!.id;
  };
  const before = await db.$count(tasks);
  const recurrenceId = await start(portada.id);
  const one = runRecurrence(db, { recurrenceId });
  await waitForBackend(db, "PgSleep");
  const rest = [1, 2, 3].map(() => runRecurrence(db, { recurrenceId }));
  const made = await Promise.all([one, ...rest]);
  expect(made.filter((id) => id !== null)).toHaveLength(1);
  expect(await db.$count(tasks)).toBe(before + 1);

  // Dejar de repetirla mientras se crea: espera, y la serie sigue en la nueva.
  await db.delete(recurrences);
  const other = await start(texto.id);
  const run = runRecurrence(db, { recurrenceId: other });
  await waitForBackend(db, "PgSleep");
  await clearRecurrence(db, { actor, taskId: texto.id });
  expect(await db.select({ taskId: recurrences.taskId }).from(recurrences)).toEqual([
    { taskId: (await run)! },
  ]);
}, 60_000);
