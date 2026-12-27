import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { EMAIL_BY_DEFAULT } from "../../notifications/values";
import { notificationSettings } from "./settings";
import { updateNotificationSettings } from "./update-settings";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("los iniciales sin cambios guardados y, si no, los de la cuenta y no los de otra", async () => {
  const actor = session(world.people.owner);
  await updateNotificationSettings(db, { actor, changes: { shared: true } });
  const other = await notificationSettings(db, { actor: session(world.people.member) });
  expect(other).toEqual(EMAIL_BY_DEFAULT);
  // Tocar lo devuelto no cambia los iniciales de nadie.
  other.mention = false;
  expect(await notificationSettings(db, { actor })).toEqual({ ...EMAIL_BY_DEFAULT, shared: true });
});
