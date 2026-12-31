// Una regla por horario de verdad: el worker la dispara al llegar su hora, una vez, y hace lo suyo.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createAutomation } from "@foco/core";
import { sql } from "drizzle-orm";
import { addBoard, addProject, addTask } from "../../../packages/core/test/work";
import { setUp, until } from "../test/support";

const lines: string[] = [];
let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp({ listen: true, automationMs: 100, lines });
});
afterAll(() => s.tearDown());

test("al llegar su hora comenta en la tarea, y no otra vez", async () => {
  const { id, actor } = await s.account("ana@foco.test");
  const workspaceId = await s.workspace("HOR", id, []);
  const projectId = await addProject(s.db, { workspaceId });
  const { boardId, columns } = await addBoard(s.db, { workspaceId, projectId });
  await addTask(s.db, { workspaceId, boardId, columnId: columns.active });
  const { automationId } = await createAutomation(s.db, {
    actor,
    projectId,
    name: "Cada día",
    rule: {
      trigger: { type: "schedule", cron: "0 9 * * *" },
      conditions: [],
      actions: [{ type: "comment", template: "Toca" }],
    },
  });
  const comments = async () =>
    (
      (await s.db.execute(sql`SELECT count(*)::int AS n FROM comments`)) as unknown as {
        rows: { n: number }[];
      }
    ).rows[0]!.n;
  await Bun.sleep(500);
  expect(await comments()).toBe(0);
  await s.db.execute(sql`UPDATE automations SET next_at = now() WHERE id = ${automationId}`);
  await until(async () => (await comments()) > 0, 20_000);
  await Bun.sleep(1_000);
  expect(await comments()).toBe(1);
}, 30_000);

test("la que falla se prueba cada vez más tarde; por vencimiento, en cada pasada, o ya habría vencido", async () => {
  const { id, actor } = await s.account("eva@foco.test");
  await s.db.execute(sql`UPDATE "user" SET timezone = 'UTC' WHERE id = ${id}`);
  const workspaceId = await s.workspace("VEN", id, []);
  const projectId = await addProject(s.db, { workspaceId });
  const { boardId, columns } = await addBoard(s.db, { workspaceId, projectId });
  const at = Temporal.Now.zonedDateTimeISO("UTC").add({ hours: 12 });
  const { id: taskId } = await addTask(s.db, {
    workspaceId,
    boardId,
    columnId: columns.active,
    dueDate: at.toPlainDate().toString(),
  });
  await s.db
    .execute(sql`UPDATE tasks SET due_time = ${at.toPlainTime().toString({ smallestUnit: "minute" })}
    WHERE id = ${taskId}`);
  // Ningún disparo de este workspace sale.
  await s.db.execute(sql`CREATE FUNCTION test_no_firing() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.type = 'automation.due' THEN RAISE EXCEPTION 'no'; END IF; RETURN NEW; END $$`);
  await s.db.execute(sql`CREATE TRIGGER test_no_firing BEFORE INSERT ON events
    FOR EACH ROW EXECUTE FUNCTION test_no_firing()`);
  const create = async (trigger: { type: "due_soon" } | { type: "schedule"; cron: string }) =>
    (
      await createAutomation(s.db, {
        actor,
        projectId,
        name: trigger.type,
        rule: { trigger, conditions: [], actions: [{ type: "comment", template: "Toca" }] },
      })
    ).automationId;
  const daily = await create({ type: "schedule", cron: "0 9 * * *" });
  await s.db.execute(sql`UPDATE automations SET next_at = now() WHERE id = ${daily}`);
  const soon = await create({ type: "due_soon" });
  const waitsOf = (automationId: string) =>
    lines
      .map((line) => JSON.parse(line) as { automationId?: string; retryInMs?: number })
      .filter((line) => line.automationId === automationId)
      .map(({ retryInMs }) => retryInMs);
  // Con espera, seis fallos tardarían más de 6 s.
  await until(() => waitsOf(soon).length >= 6 && waitsOf(daily).length >= 2);
  expect(new Set(waitsOf(soon))).toEqual(new Set([100]));
  expect(waitsOf(daily).slice(0, 2)).toEqual([200, 400]);
}, 30_000);
