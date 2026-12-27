// race.expire-while-workspace-deleted: caducar adjuntos no espera a un workspace que se está borrando ni
// lo hace esperar a él. Con Postgres de verdad: hacen falta dos conexiones.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { addAttachment } from "../../../test/attachments";
import { createWorld } from "../../../test/fixtures/world";
import { createPgTestDb } from "../../../test/pg";
import { organization } from "../../db/schema/auth";
import { attachments } from "../../db/schema/attachments";
import { expireAttachments } from "./expire";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
beforeAll(async () => {
  // En las dos conexiones: si una espera a la otra, falla en vez de quedarse colgado.
  db = await createPgTestDb({ sessionSql: "SET statement_timeout = '10s'" });
});
afterAll(() => db.close());

test("race.expire-while-workspace-deleted: caduca los demás y el borrado termina", async () => {
  const world = await createWorld(db as unknown as Parameters<typeof createWorld>[0]);
  const { foc, otr } = world.workspaces;
  const { portada, factura } = world.work.tasks;
  await addAttachment(db, {
    workspaceId: foc,
    taskId: portada.id,
    uploadedBy: world.people.member,
  });
  const other = await addAttachment(db, {
    workspaceId: otr,
    taskId: factura.id,
    uploadedBy: world.people.outsider,
  });
  await db.execute(sql`UPDATE attachments SET created_at = now() - interval '2 days'`);
  const expire = () => expireAttachments(db, { olderThanHours: 24, batch: 10 });

  await db.transaction(async (tx) => {
    // Como `deleteWorkspace`: primero el workspace y después, en cascada, lo suyo.
    await tx.select().from(organization).where(eq(organization.id, foc)).for("update");
    // Sin esperar: si esperase, este bloqueo no se soltaría nunca.
    expect(await expire()).toBe(1);
    await tx.delete(organization).where(eq(organization.id, foc));
  });
  expect(await db.select().from(attachments)).toEqual([]);
  expect(other.id).toBeString();
  expect(await expire()).toBe(0);
}, 30_000);
