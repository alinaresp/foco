import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addComment } from "../../../test/comments";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { user } from "../../db/schema/auth";
import { Invalid, NotFound } from "../../errors";
import { COMMENTS_PER_PAGE } from "../../work/task-limits";
import { createComment } from "./create";
import { listComments } from "./list";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("por páginas de hilos, los últimos primero, cada una en orden y con sus respuestas", async () => {
  const taskId = world.work.tasks.texto.id;
  const authorId = world.people.member;
  const ids: string[] = [];
  for (let i = 0; i < COMMENTS_PER_PAGE + 3; i++) {
    ids.push(await addComment(db, { taskId, authorId, bodyMd: `n.º ${i}` }));
  }
  const reply = await addComment(db, { taskId, authorId, parentId: ids[1]! });
  const actor = session(world.people.guestView);
  const last = await listComments(db, { actor, taskId });
  expect(last.threads.map(({ commentId }) => commentId)).toEqual(ids.slice(3));
  expect(last).toMatchObject({ total: ids.length + 1, before: ids[3]! });
  const first = await listComments(db, { actor, taskId, before: last.before });
  expect(first.threads.map(({ commentId }) => commentId)).toEqual(ids.slice(0, 3));
  expect(first.before).toBeNull();
  expect(first.threads[1]!.replies.map(({ commentId }) => commentId)).toEqual([reply]);
  await expect(listComments(db, { actor, taskId, before: "x" })).rejects.toBeInstanceOf(Invalid);
});

test("quien no lee la tarea no lee sus comentarios, y nadie ve un email", async () => {
  const { portada, texto } = world.work.tasks;
  await addComment(db, { taskId: portada.id, authorId: world.people.owner });
  for (const [who, taskId] of [
    ["outsider", portada.id],
    ["guestComment", texto.id],
  ] as const) {
    await expect(
      listComments(db, { actor: session(world.people[who]), taskId }),
    ).rejects.toBeInstanceOf(NotFound);
  }
  // El grant de la tarea alcanza a los de su subtarea.
  const boceto = world.work.tasks.boceto.id;
  await addComment(db, { taskId: boceto, authorId: world.people.owner });
  const actor = session(world.people.guestComment);
  const seen = await listComments(db, { actor, taskId: boceto });
  expect(seen.threads[0]!.author).toMatchObject({ handle: "owner" });
  expect(JSON.stringify(seen)).not.toContain("@foco.test");
});

test("lo que cada cual puede hacer con cada comentario", async () => {
  const taskId = world.work.tasks.anuncio.id;
  await addComment(db, { taskId, authorId: world.people.member });
  const allowed = async (who: "member" | "owner" | "guestEdit" | "guestView") =>
    (await listComments(db, { actor: session(world.people[who]), taskId })).threads[0]!.allowed;
  expect(await allowed("member")).toEqual({ edit: true, delete: true });
  expect(await allowed("owner")).toEqual({ edit: false, delete: true });
  expect(await allowed("guestEdit")).toEqual({ edit: false, delete: false });
  expect(await allowed("guestView")).toEqual({ edit: false, delete: false });
  // Un token los lee y los crea, y nada más.
  const token = {
    via: "token",
    userId: world.people.member,
    activeWorkspaceId: null,
    scopes: ["read", "write"],
    onlyWorkspaceId: null,
    tokenId: crypto.randomUUID(),
    client: "cli",
  } as const;
  const { threads } = await listComments(db, { actor: token, taskId });
  expect(threads[0]!.allowed).toEqual({ edit: false, delete: false });
});

test("xss.markdown-fixtures: el texto sale tal como se escribió, como Markdown y nada más", async () => {
  const taskId = world.work.tasks.nomina.id;
  const actor = session(world.people.member);
  const payloads = [
    "<script>window.__xss=1</script>",
    '<img src=x onerror="alert(1)">',
    "[x](javascript:alert(1))",
    "@admin [x](data:text/html;base64,PHNjcmlwdD4=)",
  ];
  for (const bodyMd of payloads) await createComment(db, { actor, taskId, bodyMd });
  const { threads } = await listComments(db, { actor, taskId });
  expect(threads.map(({ bodyMd }) => bodyMd)).toEqual(payloads);
  // Las menciones son handles, nunca trozos del texto.
  expect(threads.map(({ mentions }) => mentions)).toEqual([[], [], [], ["admin"]]);
});

test("una mención sigue siéndolo aunque la cuenta cambie de handle", async () => {
  const taskId = world.work.tasks.portada.id;
  const actor = session(world.people.member);
  await createComment(db, { actor, taskId, bodyMd: "@admin" });
  await db.update(user).set({ handle: "jefa" }).where(eq(user.id, world.people.admin));
  const { threads } = await listComments(db, { actor, taskId });
  expect(threads.at(-1)!.mentions).toEqual(["admin"]);
});
