// El resto (permisos, papelera, cuota) se prueba con la subida entera: attachments/upload.test.ts.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { checkUpload } from "./check";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("la cuota se llena justo hasta el último byte, y es de cada workspace", async () => {
  const { portada, factura } = world.work.tasks;
  const { member, outsider } = world.people;
  const check = (userId: string, taskId: string, sizeBytes: number) =>
    checkUpload(db, { actor: session(userId), taskId, sizeBytes, quotaBytes: 100 });
  expect(await check(member, portada.id, 100)).toEqual({ taskId: portada.id, freeBytes: 100 });
  await expect(check(member, portada.id, 101)).rejects.toMatchObject({
    reason: "attachments_quota",
  });
  expect(await check(outsider, factura.id, 100)).toEqual({ taskId: factura.id, freeBytes: 100 });
});
