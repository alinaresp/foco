// Las bases de test salen de una copia ya migrada: tienen que ser la misma base que deja migrar, y
// cada una independiente de las demás.
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { createTestDb } from "./db";

const SHAPE = `
  SELECT 'columna' AS kind, table_schema || '.' || table_name AS owner,
    concat_ws(' ', column_name, data_type, is_nullable, column_default) AS what
  FROM information_schema.columns WHERE table_schema IN ('public', 'drizzle')
  UNION ALL SELECT 'índice', schemaname || '.' || tablename, indexdef FROM pg_indexes
  WHERE schemaname IN ('public', 'drizzle')
  UNION ALL SELECT 'restricción', conrelid::regclass::text, conname || pg_get_constraintdef(oid)
  FROM pg_constraint WHERE conrelid <> 0
  UNION ALL SELECT 'disparador', tgrelid::regclass::text, pg_get_triggerdef(oid)
  FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL SELECT 'migración', id::text, hash FROM drizzle.__drizzle_migrations
  ORDER BY 1, 2, 3`;

test("la copia es la base que dejan las migraciones", async () => {
  const migrated = new PGlite({ extensions: { btree_gist } });
  await migrate(drizzle({ client: migrated, casing: "snake_case" }), {
    migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
  });
  const db = await createTestDb();
  const expected = (await migrated.query(SHAPE)).rows;
  expect(expected.length).toBeGreaterThan(100);
  expect((await db.client.query(SHAPE)).rows).toEqual(expected);
  await Promise.all([migrated.close(), db.close()]);
  // Es el único que migra desde cero con PGlite: con el equipo cargado puede tardar.
}, 120_000);

test("lo que se escribe en una no llega a otra", async () => {
  const [one, two] = await Promise.all([createTestDb(), createTestDb()]);
  await one.execute(sql`CREATE TABLE solo_en_una (id int)`);
  const found = await two.execute(sql`SELECT to_regclass('solo_en_una') AS name`);
  expect(found.rows).toEqual([{ name: null }]);
  const three = await createTestDb();
  expect((await three.execute(sql`SELECT to_regclass('solo_en_una') AS name`)).rows).toEqual([
    { name: null },
  ]);
  await Promise.all([one.close(), two.close(), three.close()]);
});
