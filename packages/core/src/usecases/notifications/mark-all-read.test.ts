import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { mentioned } from "../../../test/notifications";
import { notifications } from "../../db/schema/notifications";
import { Invalid } from "../../errors";
import { markAllNotificationsRead } from "./mark-all-read";
import { unreadNotifications } from "./unread";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());
beforeEach(() => db.delete(notifications));

test("hasta el último que se vio: ni los posteriores ni los de otra cuenta", async () => {
  const actor = session(world.people.member);
  const admin = session(world.people.admin);
  await mentioned(db, world, "admin");
  await mentioned(db, world, "member");
  const upTo = await mentioned(db, world, "member");
  await mentioned(db, world, "member");
  await expectEmits(db, markAllNotificationsRead, { actor, upTo }, ["notification.read"]);
  expect(await unreadNotifications(db, { actor })).toBe(1);
  expect(await unreadNotifications(db, { actor: admin })).toBe(1);
  const before = await eventState(db);
  await markAllNotificationsRead(db, { actor, upTo });
  expect(await eventState(db)).toEqual(before);
  await expect(markAllNotificationsRead(db, { actor, upTo: "x" })).rejects.toBeInstanceOf(Invalid);
});
