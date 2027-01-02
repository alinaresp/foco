import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addComment } from "../../../test/comments";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import type { Actor } from "../../auth/can";
import { comments } from "../../db/schema/comments";
import { Forbidden, NotFound } from "../../errors";
import { createComment } from "./create";
import { deleteComment } from "./delete";
import { listComments } from "./list";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const taskId = () => world.work.tasks.portada.id;
const left = (id: string) => db.select().from(comments).where(eq(comments.id, id));

test("cada cual el suyo; owner y admin, cualquiera; un token no modera", async () => {
  const { member, admin, owner, guestEdit, guestComment } = world.people;
  const own = await addComment(db, { taskId: taskId(), authorId: guestComment });
  await deleteComment(db, { actor: session(guestComment), taskId: taskId(), commentId: own });
  expect(await left(own)).toEqual([]);

  const commentId = await addComment(db, { taskId: taskId(), authorId: member });
  const token: Actor = {
    via: "token",
    userId: owner,
    activeWorkspaceId: null,
    scopes: ["read", "write", "pomodoro"],
    onlyWorkspaceId: null,
    tokenId: crypto.randomUUID(),
    client: "cli",
  };
  const before = await eventState(db);
  for (const actor of [session(guestEdit), session(guestComment), token]) {
    await expect(deleteComment(db, { actor, taskId: taskId(), commentId })).rejects.toBeInstanceOf(
      Forbidden,
    );
  }
  // idor.comment-of-other-task
  await expect(
    deleteComment(db, {
      actor: session(member),
      taskId: world.work.tasks.texto.id,
      commentId,
    }),
  ).rejects.toBeInstanceOf(NotFound);
  expect(await eventState(db)).toEqual(before);
  await deleteComment(db, { actor: session(admin), taskId: taskId(), commentId });
  expect(await left(commentId)).toEqual([]);
});

test("con respuestas queda su hueco, sin texto, autor ni menciones, hasta que se va la última", async () => {
  const { member, owner } = world.people;
  const task = world.work.tasks.texto.id;
  const { commentId } = await createComment(db, {
    actor: session(member),
    taskId: task,
    bodyMd: "Secreto para @admin",
  });
  const reply = await addComment(db, { taskId: task, authorId: owner, parentId: commentId });
  await deleteComment(db, { actor: session(member), taskId: task, commentId });
  const list = await listComments(db, { actor: session(owner), taskId: task });
  expect(list).toMatchObject({
    total: 1,
    threads: [
      {
        commentId,
        deleted: true,
        author: null,
        bodyMd: "",
        mentions: [],
        allowed: { edit: false, delete: false },
        replies: [{ commentId: reply }],
      },
    ],
  });
  expect(JSON.stringify(await left(commentId))).not.toContain("Secreto");
  await expect(
    deleteComment(db, { actor: session(owner), taskId: task, commentId }),
  ).rejects.toBeInstanceOf(NotFound);
  await deleteComment(db, { actor: session(owner), taskId: task, commentId: reply });
  expect(await left(commentId)).toEqual([]);
});
