// Repetir de verdad: el worker crea la siguiente sin que nadie se lo pida, y una serie que falla no frena a las
// demás.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { moveTask, setRecurrence } from "@foco/core";
import { sql } from "drizzle-orm";
import { addBoard, addProject, addTask } from "../../../packages/core/test/work";
import { setUp, until } from "../test/support";

const lines: string[] = [];
let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp({ listen: false, recurrenceMs: 100, lines });
});
afterAll(() => s.tearDown());

test("al terminarlas salen las siguientes, una por serie", async () => {
  const { id, actor } = await s.account("ana@foco.test");
  const workspaceId = await s.workspace("REP", id, []);
  const projectId = await addProject(s.db, { workspaceId });
  const { boardId, columns } = await addBoard(s.db, { workspaceId, projectId });
  // La primera de la lista falla siempre.
  await s.db.execute(sql`CREATE FUNCTION test_no_task() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.title = 'Rota' THEN RAISE EXCEPTION 'no'; END IF; RETURN NEW; END $$`);
  let broken = "";
  for (const [title, dueDate] of [
    ["Rota", "2026-01-01"],
    ["Regar", "2026-01-02"],
    ["Barrer", "2026-01-03"],
  ] as const) {
    const { id: taskId } = await addTask(s.db, {
      workspaceId,
      boardId,
      columnId: columns.active,
      title,
      dueDate,
    });
    await setRecurrence(s.db, { actor, taskId, rrule: "FREQ=DAILY", mode: "done" });
    if (title === "Rota") {
      const { rows } = (await s.db.execute(
        sql`SELECT id FROM recurrences WHERE task_id = ${taskId}`,
      )) as unknown as { rows: { id: string }[] };
      broken = rows[0]!.id;
    }
    if (title === "Rota") {
      await s.db.execute(sql`CREATE TRIGGER test_no_task BEFORE INSERT ON tasks
        FOR EACH ROW EXECUTE FUNCTION test_no_task()`);
    }
    await moveTask(s.db, { actor, taskId, columnId: columns.done });
  }
  const titles = async () =>
    (
      (await s.db.execute(sql`SELECT title, count(*)::int AS n FROM tasks
        GROUP BY title ORDER BY title`)) as unknown as { rows: { title: string; n: number }[] }
    ).rows.map(({ title, n }) => `${title} ${n}`);
  await until(async () => (await titles()).join() === "Barrer 2,Regar 2,Rota 1", 20_000);
  // Unas cuantas pasadas más no crean nada.
  await Bun.sleep(1_000);
  expect(await titles()).toEqual(["Barrer 2", "Regar 2", "Rota 1"]);
  // La que falla dice cuál es, y se reintenta cada vez más tarde, no en cada pasada.
  const failuresOf = () =>
    lines
      .map((line) => JSON.parse(line) as { recurrenceId?: string; retryInMs?: number })
      .filter(({ recurrenceId }) => recurrenceId !== undefined);
  await until(() => failuresOf().length > 1, 20_000);
  const failures = failuresOf();
  expect(new Set(failures.map(({ recurrenceId }) => recurrenceId))).toEqual(new Set([broken]));
  const waits = failures.map(({ retryInMs }) => retryInMs!);
  expect(waits).toEqual(waits.map((_, index) => 200 * 2 ** index));
}, 30_000);
