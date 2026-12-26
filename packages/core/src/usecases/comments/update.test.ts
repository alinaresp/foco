import { afterAll, beforeAll, expect, test } from "bun:test";
import { desc, eq } from "drizzle-orm";
import { addComment } from "../../../test/comments";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { grants } from "../../db/schema/grants";
import { user } from "../../db/schema/auth";
import { comments, mentions } from "../../db/schema/comments";
import { events } from "../../db/schema/events";
import { Forbidden, NotFound } from "../../errors";
import { createComment } from "./create";
import { updateComment } from "./update";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const taskId = () => world.work.tasks.portada.id;

test("quien lo escribió lo reescribe, y solo se nombra a los mencionados nuevos", async () => {
  const actor = session(world.people.member);
  const { commentId } = await createComment(db, { actor, taskId: taskId(), bodyMd: "@owner" });
  await updateComment(db, { actor, taskId: taskId(), commentId, bodyMd: "@owner y @admin" });
  const [event] = await db.select().from(events).orderBy(desc(events.seq)).limit(1);
  expect(event).toMatchObject({
    type: "comment.updated",
    payload: { commentId, mentioned: [world.people.admin] },
  });
  const [row] = await db.select().from(comments).where(eq(comments.id, commentId));
  expect(row!.editedAt).not.toBeNull();
  // Guardar lo mismo no emite.
  const before = await eventState(db);
  await updateComment(db, { actor, taskId: taskId(), commentId, bodyMd: "@owner y @admin " });
  expect(await eventState(db)).toEqual(before);
});

test("ni quien modera edita lo de otra persona; idor.comment-of-other-task: el de otra tarea no existe", async () => {
  const commentId = await addComment(db, { taskId: taskId(), authorId: world.people.member });
  const before = await eventState(db);
  for (const who of ["owner", "admin", "guestComment", "guestView"] as const) {
    await expect(
      updateComment(db, {
        actor: session(world.people[who]),
        taskId: taskId(),
        commentId,
        bodyMd: "Cambiado",
      }),
    ).rejects.toBeInstanceOf(Forbidden);
  }
  const { texto, factura } = world.work.tasks;
  for (const other of [texto.id, factura.id]) {
    await expect(
      updateComment(db, {
        actor: session(world.people.member),
        taskId: other,
        commentId,
        bodyMd: "Cambiado",
      }),
    ).rejects.toBeInstanceOf(NotFound);
  }
  expect(await eventState(db)).toEqual(before);
});

test("a quien le bajan el acceso a view ya no edita lo suyo", async () => {
  const userId = world.people.guestComment;
  const commentId = await addComment(db, { taskId: taskId(), authorId: userId });
  await db.update(grants).set({ level: "view" }).where(eq(grants.userId, userId));
  await expect(
    updateComment(db, { actor: session(userId), taskId: taskId(), commentId, bodyMd: "Otro" }),
  ).rejects.toBeInstanceOf(Forbidden);
});

test("una mención que sigue escrita es de quien era, aunque otra cuenta tenga ya su handle", async () => {
  const actor = session(world.people.member);
  const { commentId } = await createComment(db, { actor, taskId: taskId(), bodyMd: "@admin" });
  const rename = (userId: string, handle: string) =>
    db.update(user).set({ handle }).where(eq(user.id, userId));
  await rename(world.people.admin, "jefa");
  await rename(world.people.owner, "admin");
  await updateComment(db, { actor, taskId: taskId(), commentId, bodyMd: "@admin, míralo" });
  const kept = await db.select().from(mentions).where(eq(mentions.commentId, commentId));
  expect(kept).toEqual([{ commentId, userId: world.people.admin, handle: "admin" }]);
  const [event] = await db.select().from(events).orderBy(desc(events.seq)).limit(1);
  expect(event!.payload).toMatchObject({ mentioned: [] });
});

test("quien parte de un texto que ya es otro se entera y no lo pisa", async () => {
  const actor = session(world.people.member);
  const { commentId } = await createComment(db, { actor, taskId: taskId(), bodyMd: "Uno" });
  const edit = (bodyMd: string, from: string) =>
    updateComment(db, { actor, taskId: taskId(), commentId, bodyMd, expected: { bodyMd: from } });
  await edit("Dos", "Uno");
  await expect(edit("Tres", "Uno")).rejects.toMatchObject({ reason: "comment_changed" });
  const [row] = await db.select().from(comments).where(eq(comments.id, commentId));
  expect(row!.bodyMd).toBe("Dos");
  await edit("Tres", "Dos");
});
