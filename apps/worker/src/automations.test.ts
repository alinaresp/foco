// automations.loop-bomb de verdad: outbox, cola y reglas, sin nadie que las empuje.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { moveTask } from "@foco/core";
import { sql } from "drizzle-orm";
import { addBoard, addProject, addTask } from "../../../packages/core/test/work";
import { setUp, until } from "../test/support";

let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp({ listen: true });
  await s.listening();
});
afterAll(() => s.tearDown());

test("un cambio dispara dos reglas que se responden, y la cadena se corta sola", async () => {
  const owner = await s.account("ana@foco.test");
  const workspaceId = await s.workspace("BUC", owner.id, []);
  const projectId = await addProject(s.db, { workspaceId });
  const { boardId, columns } = await addBoard(s.db, { workspaceId, projectId });
  const { id: taskId } = await addTask(s.db, {
    workspaceId,
    boardId,
    columnId: columns.not_started,
  });
  for (const [from, to] of [
    [columns.active, columns.done],
    [columns.done, columns.active],
  ] as const) {
    const rule = {
      trigger: { type: "column_changed", to: { columnId: from } },
      conditions: [],
      actions: [{ type: "move", to: { columnId: to } }],
    };
    await s.db
      .execute(sql`INSERT INTO automations (workspace_id, project_id, name, rule, created_by)
      VALUES (${workspaceId}, ${projectId}, 'Bucle', ${JSON.stringify(rule)}::jsonb, ${owner.id})`);
  }
  await moveTask(s.db, { actor: owner.actor, taskId, columnId: columns.active });

  const outcomes = async () =>
    (
      (await s.db.execute(sql`SELECT outcome FROM automation_runs ORDER BY id`)) as unknown as {
        rows: { outcome: string }[];
      }
    ).rows.map(({ outcome }) => outcome);
  // Seis jobs, uno detrás de otro: cada uno espera al siguiente sondeo de la cola.
  await until(async () => (await outcomes()).includes("cut"), 25_000);
  expect(await outcomes()).toEqual(["done", "done", "done", "done", "done", "cut"]);
  // Cinco cambios después del de la persona: impar, acaba en la otra columna.
  const { rows } = (await s.db.execute(
    sql`SELECT column_id FROM tasks WHERE id = ${taskId}`,
  )) as unknown as { rows: { column_id: string }[] };
  expect(rows[0]!.column_id).toBe(columns.done);
}, 40_000);
