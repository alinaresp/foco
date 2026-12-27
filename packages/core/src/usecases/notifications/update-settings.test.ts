import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { Invalid } from "../../errors";
import type { EmailPreferencesChange } from "../../notifications/values";
import { notificationSettings } from "./settings";
import { updateNotificationSettings } from "./update-settings";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("cambia solo lo que llega, y repetirlo no emite nada", async () => {
  const actor = session(world.people.member);
  await updateNotificationSettings(db, { actor, changes: { mention: false } });
  const input = { actor, changes: { mention: false, reply: true } };
  const settings = await expectEmits(db, updateNotificationSettings, input, [
    "notification.settings_changed",
  ]);
  expect(settings).toMatchObject({ mention: false, assignment: true, reply: true, comment: false });
  expect(await notificationSettings(db, { actor })).toEqual(settings);
  const before = await eventState(db);
  expect(await updateNotificationSettings(db, input)).toEqual(settings);
  expect(await updateNotificationSettings(db, { actor, changes: {} })).toEqual(settings);
  expect(await eventState(db)).toEqual(before);
});

test("otro tipo, otro valor u otra cuenta: rechazados y sin cambiar nada", async () => {
  const actor = session(world.people.member);
  const before = await eventState(db);
  for (const changes of [
    { due_soon: true },
    { mention: "no" },
    { mention: null },
    { reply: false, userId: world.people.owner },
  ]) {
    await expect(
      updateNotificationSettings(db, {
        actor,
        changes: changes as unknown as EmailPreferencesChange,
      }),
    ).rejects.toBeInstanceOf(Invalid);
  }
  expect(await eventState(db)).toEqual(before);
});
