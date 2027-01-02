import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { mentioned } from "../../../test/notifications";
import { grants } from "../../db/schema/grants";
import { notifications } from "../../db/schema/notifications";
import { Forbidden, Invalid } from "../../errors";
import { NOTIFICATIONS_PER_PAGE } from "../../notifications/values";
import { listNotifications } from "./list";
import { unreadNotifications } from "./unread";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());
beforeEach(() => db.delete(notifications));

test("los propios, los últimos primero, con quién, qué y dónde", async () => {
  const first = await mentioned(db, world, "member");
  const second = await mentioned(db, world, "member");
  await mentioned(db, world, "admin");
  const list = await listNotifications(db, { actor: session(world.people.member) });
  expect(list.notifications.map((one) => one.notificationId)).toEqual([second, first]);
  expect(list).toMatchObject({ before: null, timeZone: expect.any(String) });
  expect(list.notifications[0]).toMatchObject({
    kind: "mention",
    actorName: "owner",
    resource: { type: "task", key: "FOC-1", title: "Portada" },
    read: false,
  });
  expect(list.notifications[0]!.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  // Ni una palabra del comentario: puede haber cambiado o ser largo; se lee en la tarea.
  expect(JSON.stringify(list)).not.toContain("Secreto");
});

test("por páginas, sin repetir ni saltarse ninguno", async () => {
  const id = await mentioned(db, world, "member");
  const [row] = await db.select().from(notifications).where(eq(notifications.id, id));
  const { id: _id, eventId, ...rest } = row!;
  // Uno por evento y cuenta: los demás eventos del mundo de pruebas sirven de causa.
  const { rows } = (await db.execute(
    `SELECT id FROM events WHERE id <> '${eventId}' LIMIT ${NOTIFICATIONS_PER_PAGE}`,
  )) as unknown as { rows: { id: string }[] };
  const extra = NOTIFICATIONS_PER_PAGE - rows.length;
  for (let n = 0; n < extra; n += 1) await mentioned(db, world, "member");
  if (rows.length > 0) {
    await db.insert(notifications).values(rows.map((event) => ({ ...rest, eventId: event.id })));
  }
  const actor = session(world.people.member);
  const page = await listNotifications(db, { actor });
  expect(page.notifications).toHaveLength(NOTIFICATIONS_PER_PAGE);
  expect(page.before).toBe(page.notifications.at(-1)!.notificationId);
  const rest2 = await listNotifications(db, { actor, before: page.before });
  expect(rest2.notifications).toHaveLength(1);
  expect(rest2.before).toBeNull();
  const seen = [...page.notifications, ...rest2.notifications].map((one) => one.notificationId);
  expect(new Set(seen).size).toBe(NOTIFICATIONS_PER_PAGE + 1);
  await expect(listNotifications(db, { actor, before: "x" })).rejects.toBeInstanceOf(Invalid);
});

test("los de lo que ya no puede ver ni salen ni cuentan; al volver a poder, sí", async () => {
  const { guestComment } = world.people;
  const actor = session(guestComment);
  await mentioned(db, world, "guestComment");
  expect(await unreadNotifications(db, { actor })).toBe(1);
  const mine = await db.delete(grants).where(eq(grants.userId, guestComment)).returning();
  expect((await listNotifications(db, { actor })).notifications).toEqual([]);
  expect(await unreadNotifications(db, { actor })).toBe(0);
  await db.insert(grants).values(mine);
  expect((await listNotifications(db, { actor })).notifications).toHaveLength(1);
});

test("un token los lee con `read`; cuántos hay sin leer, solo la sesión", async () => {
  const [reads, writes] = ["read", "write"].map((scope) => ({
    via: "token",
    onlyWorkspaceId: null,
    tokenId: crypto.randomUUID(),
    userId: world.people.member,
    scopes: [scope],
  })) as unknown as Parameters<typeof listNotifications>[1]["actor"][];
  await mentioned(db, world, "member");
  expect((await listNotifications(db, { actor: reads! })).notifications).toHaveLength(1);
  await expect(listNotifications(db, { actor: writes! })).rejects.toBeInstanceOf(Forbidden);
  await expect(unreadNotifications(db, { actor: reads! })).rejects.toBeInstanceOf(Forbidden);
});
