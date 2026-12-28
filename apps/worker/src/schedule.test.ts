// Una regla por horario de verdad: el worker la dispara al llegar su hora, una vez, y hace lo suyo.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createAutomation } from "@foco/core";
import { sql } from "drizzle-orm";
import { addBoard, addProject, addTask } from "../../../packages/core/test/work";
import { setUp, until } from "../test/support";

let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp({ listen: true, automationMs: 100 });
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
