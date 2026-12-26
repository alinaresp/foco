import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addAttachment } from "../../../test/attachments";
import { addComment } from "../../../test/comments";
import { createTestDb, pgFailure, SQLSTATE, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { attachmentRemovals, attachments } from "../../db/schema/attachments";
import { NotFound } from "../../errors";
import { deleteComment } from "../comments/delete";
import { deleteWorkspace } from "../workspaces/delete";
import { getAttachment } from "./get";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const get = (userId: string, attachmentId: string) =>
  getAttachment(db, { actor: session(userId), attachmentId });

async function commented(taskId: string) {
  const uploadedBy = world.people.member;
  const commentId = await addComment(db, { taskId, authorId: uploadedBy });
  const file = await addAttachment(db, {
    workspaceId: world.workspaces.foc,
    taskId,
    uploadedBy,
    commentId,
  });
  return { commentId, ...file };
}

test("attachments.download-requires-read: sin poder leer la tarea, no existe", async () => {
  const { portada, texto } = world.work.tasks;
  const { member, owner, guestView, guestComment, outsider } = world.people;
  const shared = await commented(portada.id);
  for (const person of [member, owner, guestView, guestComment]) {
    expect(await get(person, shared.id)).toEqual({
      storageKey: shared.storageKey,
      name: "plano.png",
      contentType: "image/png",
    });
  }
  const other = await commented(texto.id);
  const missing = "0190a000-0000-7000-8000-00000000dead";
  for (const [person, id] of [
    [outsider, shared.id],
    [guestComment, other.id],
    [member, missing],
    [member, "../../etc/passwd"],
  ] as const) {
    await expect(get(person, id)).rejects.toBeInstanceOf(NotFound);
  }
});

test("sin publicar, solo existe para quien lo subió", async () => {
  const { member, owner } = world.people;
  const { id } = await addAttachment(db, {
    workspaceId: world.workspaces.foc,
    taskId: world.work.tasks.portada.id,
    uploadedBy: member,
  });
  await get(member, id);
  await expect(get(owner, id)).rejects.toBeInstanceOf(NotFound);
});

test("un adjunto es de la tarea de su comentario y del workspace de su tarea", async () => {
  const { portada, texto } = world.work.tasks;
  const uploadedBy = world.people.member;
  const commentId = await addComment(db, { taskId: portada.id, authorId: uploadedBy });
  for (const row of [
    { workspaceId: world.workspaces.foc, taskId: texto.id, uploadedBy, commentId },
    { workspaceId: world.workspaces.otr, taskId: portada.id, uploadedBy },
  ]) {
    expect(await pgFailure(() => addAttachment(db, row))).toMatchObject({
      code: SQLSTATE.foreignKeyViolation,
    });
  }
});

test("borrado su comentario deja de existir y su archivo queda apuntado, también en cascada", async () => {
  const { member, owner } = world.people;
  const taskId = world.work.tasks.portada.id;
  const alone = await commented(taskId);
  const answered = await commented(taskId);
  await addComment(db, { taskId, authorId: owner, parentId: answered.commentId });
  const kept = await commented(taskId);
  for (const { id, commentId } of [alone, answered]) {
    await deleteComment(db, { actor: session(member), taskId, commentId });
    await expect(get(member, id)).rejects.toBeInstanceOf(NotFound);
  }
  const removed = async () =>
    (await db.select().from(attachmentRemovals)).map(({ storageKey }) => storageKey).toSorted();
  expect(await removed()).toEqual([alone.storageKey, answered.storageKey].toSorted());

  const all = await db
    .select({ key: attachments.storageKey })
    .from(attachments)
    .where(eq(attachments.workspaceId, world.workspaces.foc));
  expect(all.map(({ key }) => key)).toContain(kept.storageKey);
  await deleteWorkspace(db, {
    actor: session(owner),
    workspaceId: world.workspaces.foc,
    confirmKey: "FOC",
  });
  expect(await removed()).toEqual(
    [alone.storageKey, answered.storageKey, ...all.map(({ key }) => key)].toSorted(),
  );
});
