import { afterAll, beforeAll, expect, test } from "bun:test";
import { asc, eq, sql } from "drizzle-orm";
import { addAttachment, publishAttachment } from "../../../test/attachments";
import { addComment } from "../../../test/comments";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { attachments } from "../../db/schema/attachments";
import { events } from "../../db/schema/events";
import { expireAttachments } from "./expire";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("caduca solo lo de más de un día sin publicar, por tandas y como cosa del sistema", async () => {
  const { portada, factura } = world.work.tasks;
  const { member, outsider } = world.people;
  const foc = { workspaceId: world.workspaces.foc, taskId: portada.id, uploadedBy: member };
  const add = async (hours: number, input = foc) => {
    const { id } = await addAttachment(db, input);
    await db
      .update(attachments)
      .set({ createdAt: sql`now() - make_interval(hours => ${hours})` })
      .where(eq(attachments.id, id));
    return id;
  };
  const old = [
    await add(25),
    await add(48),
    await add(25, {
      workspaceId: world.workspaces.otr,
      taskId: factura.id,
      uploadedBy: outsider,
    }),
  ];
  const recent = await add(23);
  const published = await add(48);
  await publishAttachment(
    db,
    published,
    await addComment(db, { taskId: portada.id, authorId: member }),
  );

  const expire = () => expireAttachments(db, { olderThanHours: 24, batch: 2 });
  expect(await expire()).toBe(2);
  expect(await expire()).toBe(1);
  const left = await db
    .select({ id: attachments.id })
    .from(attachments)
    .orderBy(asc(attachments.id));
  expect(left.map(({ id }) => id)).toEqual([recent, published].toSorted());

  const emitted = await db.select().from(events).where(eq(events.type, "attachment.removed"));
  expect(
    emitted.map(({ payload }) => (payload as { attachmentId: string }).attachmentId).toSorted(),
  ).toEqual(old.toSorted());
  for (const { actorId, actorClient } of emitted) {
    expect({ actorId, actorClient }).toEqual({ actorId: null, actorClient: "system" });
  }
  expect(new Set(emitted.map(({ workspaceId }) => workspaceId)).size).toBe(2);

  const before = await eventState(db);
  expect(await expire()).toBe(0);
  expect(await eventState(db)).toEqual(before);
});
