// recurrence.tick-creates-once con dos workers de verdad (Postgres real), y sin esperarse en círculo con quien
// cambia la tarea a la vez.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { createPgTestDb, waitForBackend } from "../../../test/pg";
import { recurrences } from "../../db/schema/recurrences";
import { tags, tasks, taskTags } from "../../db/schema/work";
import { deleteTag } from "../tags/delete";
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

test("race.delete-tag-while-repeating: el tag se está borrando al crear la siguiente: nace sin él y con los demás", async () => {
  const actor = session(world.people.owner);
  const { anuncio } = world.work.tasks;
  const workspaceId = world.workspaces.foc;
  const made = await db
    .insert(tags)
    .values([
      { workspaceId, name: "se va" },
      { workspaceId, name: "se queda" },
    ])
    .returning({ id: tags.id });
  const [gone, kept] = made.map(({ id }) => id);
  await db
    .insert(taskTags)
    .values(made.map(({ id }) => ({ taskId: anuncio.id, tagId: id, workspaceId })));
  await db.delete(recurrences);
  await setRecurrence(db, { actor, taskId: anuncio.id, rrule: "FREQ=DAILY", mode: "done" });
  await moveTask(db, {
    actor,
    taskId: anuncio.id,
    columnId: world.work.boards.campana.columns.done,
  });
  const [series] = await db.select({ id: recurrences.id }).from(recurrences);
  // Más de lo que tarda en crearse la tarea: la copia de los tags llega con el borrado a medias.
  await db.execute(sql`CREATE FUNCTION test_slow_tag() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(2); RETURN OLD; END $$`);
  await db.execute(sql`CREATE TRIGGER test_slow_tag BEFORE DELETE ON tags
    FOR EACH ROW EXECUTE FUNCTION test_slow_tag()`);
  const removing = deleteTag(db, { actor, tagId: gone!, name: "se va", tasks: 1 });
  await waitForBackend(db, "PgSleep");
  const [taskId] = await Promise.all([runRecurrence(db, { recurrenceId: series!.id }), removing]);
  const copied = await db
    .select({ tagId: taskTags.tagId })
    .from(taskTags)
    .where(eq(taskTags.taskId, taskId!));
  expect(copied).toEqual([{ tagId: kept! }]);
}, 60_000);
