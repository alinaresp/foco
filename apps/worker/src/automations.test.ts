// automations.loop-bomb de verdad: outbox, cola y reglas, sin nadie que las empuje.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createLogger, type Jobs, moveTask } from "@foco/core";
import { sql } from "drizzle-orm";
import { addBoard, addProject, addTask } from "../../../packages/core/test/work";
import { APP_URL, setUp, until } from "../test/support";
import { handleJobs } from "./jobs";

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

test("una regla que falla siempre para a las siguientes, menos en el último intento", async () => {
  const owner = await s.account("bea@foco.test");
  const workspaceId = await s.workspace("FAL", owner.id, []);
  const projectId = await addProject(s.db, { workspaceId });
  const { boardId, columns } = await addBoard(s.db, { workspaceId, projectId });
  const place = { workspaceId, boardId, columnId: columns.not_started };
  const { id: taskId } = await addTask(s.db, place);
  await moveTask(s.db, { actor: owner.actor, taskId, columnId: columns.active });
  // Después de moverla, para que la cola del worker no las ejecute.
  await until(async () => {
    const { rows } = (await s.db.execute(
      sql`SELECT count(*)::int AS n FROM pgboss.job WHERE state <> 'completed'`,
    )) as unknown as { rows: { n: number }[] };
    return rows[0]!.n === 0;
  });
  for (const [name, template] of [
    ["Rota", "falla"],
    ["Sana", "bien"],
    ["Otra rota", "falla"],
  ] as const) {
    const rule = {
      trigger: { type: "column_changed", to: null },
      conditions: [],
      actions: [{ type: "comment", template }],
    };
    await s.db
      .execute(sql`INSERT INTO automations (workspace_id, project_id, name, rule, created_by)
      VALUES (${workspaceId}, ${projectId}, ${name}, ${JSON.stringify(rule)}::jsonb, ${owner.id})`);
  }
  await s.db.execute(sql`CREATE FUNCTION test_no_comment() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.body_md = 'falla' THEN RAISE EXCEPTION 'no'; END IF; RETURN NEW; END $$`);
  await s.db.execute(sql`CREATE TRIGGER test_no_comment BEFORE INSERT ON comments
    FOR EACH ROW EXECUTE FUNCTION test_no_comment()`);
  let handler: Parameters<Jobs["onEventProcess"]>[0] | undefined;
  const queue = {
    onEventProcess: async (given: typeof handler) => void (handler = given),
    onNotificationEmail: async () => {},
    onFocusComplete: async () => {},
  } as unknown as Jobs;
  const lines: string[] = [];
  const log = createLogger(
    { service: "worker", level: "error" },
    { write: (line: string) => void lines.push(line) },
  );
  const mailer = { notification: async () => true } as never;
  await handleJobs(queue, { db: s.db, log, appUrl: APP_URL, mailer });
  const { rows } = (await s.db.execute(sql`SELECT id, seq::int FROM events
    WHERE type = 'task.moved' AND task_id = ${taskId}`)) as unknown as {
    rows: { id: string; seq: number }[];
  };
  const data = { eventId: rows[0]!.id, seq: rows[0]!.seq };
  const comments = async () =>
    (
      (await s.db.execute(
        sql`SELECT body_md FROM comments WHERE task_id = ${taskId}`,
      )) as unknown as { rows: { body_md: string }[] }
    ).rows.map(({ body_md }) => body_md);
  await expect(handler!(data, { last: false })).rejects.toThrow();
  expect(await comments()).toEqual([]);
  await expect(handler!(data, { last: true })).rejects.toThrow();
  expect(await comments()).toEqual(["bien"]);
  // Cada fallo, con su regla: en el primer intento, solo la primera; en el último, las dos.
  const { rows: rules } = (await s.db.execute(
    sql`SELECT id, name FROM automations WHERE project_id = ${projectId}`,
  )) as unknown as { rows: { id: string; name: string }[] };
  const nameOf = new Map(rules.map(({ id, name }) => [id, name]));
  const failed = lines.map((line) => JSON.parse(line) as { automationId: string; eventId: string });
  expect(failed.map(({ automationId }) => nameOf.get(automationId))).toEqual([
    "Rota",
    "Rota",
    "Otra rota",
  ]);
  expect(new Set(failed.map(({ eventId }) => eventId))).toEqual(new Set([data.eventId]));
}, 40_000);
