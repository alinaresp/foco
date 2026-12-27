import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addAttachment, publishAttachment } from "../../../test/attachments";
import { addComment } from "../../../test/comments";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { attachmentRemovals, attachments } from "../../db/schema/attachments";
import { NotFound } from "../../errors";
import { trashTask } from "../tasks/trash";
import { removeAttachment } from "./remove";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const draft = (uploadedBy: string, taskId = world.work.tasks.portada.id) =>
  addAttachment(db, { workspaceId: world.workspaces.foc, taskId, uploadedBy });
const exists = async (id: string) =>
  (await db.select().from(attachments).where(eq(attachments.id, id))).length === 1;

test("quien lo subió lo quita, y su archivo queda apuntado para borrarlo", async () => {
  const { member } = world.people;
  const { id, storageKey } = await draft(member);
  await removeAttachment(db, { actor: session(member), attachmentId: id });
  expect(await exists(id)).toBe(false);
  const removals = await db.select().from(attachmentRemovals);
  expect(removals.map((one) => one.storageKey)).toContain(storageKey);
  await expect(
    removeAttachment(db, { actor: session(member), attachmentId: id }),
  ).rejects.toBeInstanceOf(NotFound);
});

test("nadie más lo quita, ni siquiera quien manda; y uno publicado ya no se quita solo", async () => {
  const { member, owner, outsider } = world.people;
  const { id } = await draft(member);
  const before = await eventState(db);
  for (const who of [owner, outsider]) {
    await expect(
      removeAttachment(db, { actor: session(who), attachmentId: id }),
    ).rejects.toBeInstanceOf(NotFound);
  }
  await expect(
    removeAttachment(db, { actor: session(member), attachmentId: "../x" }),
  ).rejects.toBeInstanceOf(NotFound);
  const commentId = await addComment(db, {
    taskId: world.work.tasks.portada.id,
    authorId: member,
  });
  await publishAttachment(db, id, commentId);
  await expect(
    removeAttachment(db, { actor: session(member), attachmentId: id }),
  ).rejects.toBeInstanceOf(NotFound);
  expect(await exists(id)).toBe(true);
  expect(await eventState(db)).toEqual(before);
});

test("también con la tarea en la papelera", async () => {
  const { member } = world.people;
  const taskId = world.work.tasks.texto.id;
  const { id } = await draft(member, taskId);
  await trashTask(db, { actor: session(world.people.owner), taskId });
  await removeAttachment(db, { actor: session(member), attachmentId: id });
  expect(await exists(id)).toBe(false);
});
