import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { mentioned } from "../../../test/notifications";
import { notifications } from "../../db/schema/notifications";
import { Forbidden, NotFound } from "../../errors";
import { listNotifications } from "./list";
import { markNotificationRead } from "./mark-read";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());
beforeEach(() => db.delete(notifications));

test("marca solo ese, y repetirlo no cambia nada", async () => {
  const actor = session(world.people.member);
  const notificationId = await mentioned(db, world, "member");
  await mentioned(db, world, "member");
  const input = { actor, notificationId };
  await expectEmits(db, markNotificationRead, input, ["notification.read"]);
  const { notifications: now } = await listNotifications(db, { actor });
  expect(now.map((one) => one.read)).toEqual([false, true]);
  const before = await eventState(db);
  await markNotificationRead(db, input);
  expect(await eventState(db)).toEqual(before);
});

test("con un token hace falta `write`", async () => {
  const notificationId = await mentioned(db, world, "member");
  const as = (scope: string) =>
    ({
      via: "token",
      onlyWorkspaceId: null,
      tokenId: crypto.randomUUID(),
      userId: world.people.member,
      scopes: [scope],
      client: "cli",
    }) as unknown as Parameters<typeof markNotificationRead>[1]["actor"];
  await expect(
    markNotificationRead(db, { actor: as("read"), notificationId }),
  ).rejects.toBeInstanceOf(Forbidden);
  const mine = await listNotifications(db, { actor: session(world.people.member) });
  expect(mine.notifications[0]!.read).toBe(false);
});

test("notifications.markRead-foreign-returns-not-found", async () => {
  const notificationId = await mentioned(db, world, "member");
  const before = await eventState(db);
  // Ni para quien administra el workspace; e igual que si no existiera o no fuera un id.
  for (const [who, id] of [
    ["owner", notificationId],
    ["outsider", notificationId],
    ["member", crypto.randomUUID()],
    ["member", "no-es-un-id"],
  ] as const) {
    await expect(
      markNotificationRead(db, { actor: session(world.people[who]), notificationId: id }),
    ).rejects.toBeInstanceOf(NotFound);
  }
  expect(await eventState(db)).toEqual(before);
  const list = await listNotifications(db, { actor: session(world.people.member) });
  expect(list.notifications[0]!.read).toBe(false);
});
