// ops.expired-credentials-purged en el worker: al arrancar y cada cierto tiempo borra las sesiones
// caducadas y las verificaciones vencidas, sin tocar las vigentes. Y vacía la papelera y limpia
// los adjuntos (TRD D112, D104).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { bytes } from "../../../packages/core/test/attachments";
import { createWorld } from "../../../packages/core/test/fixtures/world";
import { setUp, until } from "../test/support";

let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp({ listen: false, purgeMs: 50 });
});
afterAll(() => s.tearDown());

const count = async (table: "session" | "verification") => {
  const { rows } = await s.db.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}`,
  );
  return rows[0]!.n;
};

test("ops.expired-credentials-purged: las borra solo, una pasada tras otra", async () => {
  const ana = await s.account("ana@foco.test");
  const live = await count("session");
  expect(live).toBeGreaterThan(0);
  for (let round = 0; round < 2; round += 1) {
    await s.db.execute(sql`INSERT INTO session (user_id, token, expires_at)
                           VALUES (${ana.id}, ${crypto.randomUUID()}, now() - interval '1 second')`);
    await s.db.execute(sql`INSERT INTO verification (identifier, value, expires_at)
                           VALUES ('reset-password:x', ${ana.id}, now() - interval '1 second')`);
    await until(async () => (await count("session")) === live);
    await until(async () => (await count("verification")) === 0);
  }
});

test("trash.purge-after-30-days: elimina lo que lleva 30 días en la papelera", async () => {
  const world = await createWorld(s.db);
  const { portada, nomina } = world.work.tasks;
  for (const [id, days] of [
    [portada.id, 31],
    [nomina.id, 29],
  ] as const) {
    await s.db.execute(
      sql`UPDATE tasks SET deleted_at = now() - make_interval(days => ${days}) WHERE id = ${id}`,
    );
  }
  const left = async () =>
    (
      await s.db.execute<{ id: string }>(
        sql`SELECT id FROM tasks WHERE id IN (${portada.id}, ${nomina.id})`,
      )
    ).rows;
  await until(async () => (await left()).length === 1);
  expect(await left()).toEqual([{ id: nomina.id }]);
});

test("notifications.email-flood: retira del cupo lo de hace más de una hora, sea de quien sea", async () => {
  const bea = await s.account("bea@foco.test");
  await s.db
    .execute(sql`INSERT INTO notification_emails (notification_id, user_id, actor_id, reserved_at)
    SELECT gen_random_uuid(), ${bea.id}, gen_random_uuid(), now() - make_interval(mins => m)
    FROM unnest(ARRAY[50, 61]) AS m`);
  const left = async () =>
    (await s.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM notification_emails`))
      .rows[0]!.n;
  await until(async () => (await left()) === 1);
});

test("limpia los adjuntos en cada pasada", async () => {
  const key = crypto.randomUUID();
  await s.storage.put(key, bytes("contenido"));
  await s.db
    .execute(sql`INSERT INTO attachment_removals (storage_key, workspace_id, size_bytes, removed_at)
                         VALUES (${key}, ${crypto.randomUUID()}, 9, now() - interval '25 hours')`);
  await until(async () => (await s.storage.stat(key)) === null);
});
