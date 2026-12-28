// Avisos de vencimiento de verdad: el worker los manda sin que nadie se lo pida, y una vez.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { addBoard, addProject, addTask } from "../../../packages/core/test/work";
import { setUp, until } from "../test/support";

let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp({ listen: true, reminderMs: 100 });
});
afterAll(() => s.tearDown());

test("a quien la tiene asignada, y ninguna más aunque se siga mirando", async () => {
  const { id } = await s.account("ana@foco.test");
  const workspaceId = await s.workspace("VEN", id, []);
  const projectId = await addProject(s.db, { workspaceId });
  const { boardId, columns } = await addBoard(s.db, { workspaceId, projectId });
  // Dentro de doce horas en la zona de la cuenta: siempre a menos de 24 y sin llegar aún.
  await s.db.execute(sql`UPDATE "user" SET timezone = 'UTC' WHERE id = ${id}`);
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
  await s.db.execute(sql`INSERT INTO task_assignees (task_id, user_id) VALUES (${taskId}, ${id})`);
  const told = async () =>
    (
      (await s.db.execute(
        sql`SELECT kind FROM notifications WHERE user_id = ${id}`,
      )) as unknown as {
        rows: { kind: string }[];
      }
    ).rows.map(({ kind }) => kind);
  await until(async () => (await told()).length > 0, 20_000);
  await Bun.sleep(1_000);
  expect(await told()).toEqual(["due_soon"]);
}, 30_000);
