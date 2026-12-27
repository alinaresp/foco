import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { mentioned } from "../../../test/notifications";
import { notifications } from "../../db/schema/notifications";
import { markNotificationRead } from "./mark-read";
import { unreadNotifications } from "./unread";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());
beforeEach(() => db.delete(notifications));

test("cuenta los propios sin leer, y ninguno de otra cuenta", async () => {
  const actor = session(world.people.member);
  expect(await unreadNotifications(db, { actor })).toBe(0);
  const notificationId = await mentioned(db, world, "member");
  await mentioned(db, world, "member");
  await mentioned(db, world, "admin");
  expect(await unreadNotifications(db, { actor })).toBe(2);
  await markNotificationRead(db, { actor, notificationId });
  expect(await unreadNotifications(db, { actor })).toBe(1);
});
