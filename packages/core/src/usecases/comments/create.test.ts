import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addAttachment } from "../../../test/attachments";
import { addComment } from "../../../test/comments";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { canMentionAt, mentionedHandles } from "../../schemas/mentioned-handles";
import { COMMENT_MAX } from "../../schemas/comment";
import { attachments } from "../../db/schema/attachments";
import { comments, mentions, taskWatchers } from "../../db/schema/comments";
import { events } from "../../db/schema/events";
import { Conflict, Forbidden, Invalid, NotFound } from "../../errors";
import { MAX_REPLIES_PER_COMMENT } from "../../work/task-limits";
import { trashTask } from "../tasks/trash";
import { createComment } from "./create";
import { listComments } from "./list";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const payloadOf = async (commentId: string) =>
  (await db.select({ payload: events.payload, type: events.type }).from(events)).find(
    ({ type, payload }) =>
      type === "comment.created" && (payload as { commentId: string }).commentId === commentId,
  )!.payload;
const mentionsOf = async (commentId: string) =>
  (await db.select().from(mentions).where(eq(mentions.commentId, commentId))).map(
    ({ userId }) => userId,
  );

test("dónde se puede mencionar: ni en código ni en un enlace", () => {
  const cases: [string, boolean][] = [
    ["Hola @|", true],
    ["Hola @ad|a, ¿lo ves?", true],
    ["`@|`", false],
    ["```\n@|", false],
    ["Mira:\n\n    @a|", false],
    ["[@a|](https://a.test)", false],
    ["`código` y @|", true],
  ];
  for (const [text, can] of cases) {
    const at = text.indexOf("|");
    const typed = /@(\w*)$/.exec(text.slice(0, at))![1]!;
    expect([text, canMentionAt(text.replace("|", ""), at, typed)]).toEqual([text, can]);
  }
});

test("qué es una mención: ni un email, ni parte de una palabra, ni lo que está en código", () => {
  const cases: [string, string[]][] = [
    ["Hola @ada y @Grace_1, ¿lo veis? @ada", ["ada", "grace_1"]],
    ["(@ada) **@bob_2**: @eve.", ["ada", "bob_2", "eve"]],
    ["ada@foco.test @ada@foco x@ada ñ@ada @adañ /@ada", []],
    ["`@ada` y ``` @bob ``` y @eve", ["eve"]],
    ["```\n@ada", []],
    ["~~~ts\n@ada\n```\n~~~~\n@eve", ["eve"]],
    ["Mira:\n\n    @ada\n\n@eve", ["eve"]],
    ["Sigue el párrafo\n    @ada", ["ada"]],
    ["- uno\n\n    @ada", ["ada"]],
    ["> ```\n> @ada\n> ```\n> @eve", ["eve"]],
    ["``@ada ` @bob`` y ` suelta @eve", ["eve"]],
    ["- ~~~\n  @ada\n  ~~~\n- @eve", ["eve"]],
    ["1. > ```\n   > @ada\n\n@eve", ["eve"]],
    ["[@ada](https://a.test) <b title='@bob'>@eve</b>", ["eve"]],
    ["@_ana_, _hola @bob_ y __@eve__", ["_ana_", "bob", "eve"]],
    ["foo@_bar_ y @eve", ["eve"]],
    ["@__ana__ y @a_na_ y @_no va_", ["__ana__", "a_na_"]],
    // La web lo muestra tal cual, sin formato: tampoco menciona.
    [`@ada ${"[".repeat(30)}`, []],
    ["` abre\n\n@ada ` cierra", ["ada"]],
    [`@ab @${"a".repeat(31)}`, []],
  ];
  for (const [text, handles] of cases)
    expect([text, mentionedHandles(text).toSorted()]).toEqual([text, handles.toSorted()]);
  // Lo peor que cabe en un comentario: nada más largo llega a analizarse.
  const start = performance.now();
  for (const hostile of ["`", "`a``b", "> ", "~~~\n", "@a\n\n    ", "[", "*a", "_@a", "- a\n"])
    mentionedHandles(`@ada ${hostile.repeat(COMMENT_MAX)}`.slice(0, COMMENT_MAX));
  expect(performance.now() - start).toBeLessThan(2_000);
});

describe("comentar", () => {
  test("quien puede comentar, y desde entonces la observa; con view, no", async () => {
    const taskId = world.work.tasks.portada.id;
    for (const who of ["member", "guestComment", "guestEdit"] as const) {
      const { commentId } = await createComment(db, {
        actor: session(world.people[who]),
        taskId,
        bodyMd: "\n \n  Hola\r\nequipo  \n",
      });
      const [row] = await db.select().from(comments).where(eq(comments.id, commentId));
      expect(row).toMatchObject({ bodyMd: "  Hola\nequipo", authorId: world.people[who] });
    }
    const watchers = await db.select().from(taskWatchers).where(eq(taskWatchers.taskId, taskId));
    expect(watchers.map(({ userId }) => userId).toSorted()).toEqual(
      [world.people.member, world.people.guestComment, world.people.guestEdit].toSorted(),
    );
    const before = await eventState(db);
    const as = (userId: string) =>
      createComment(db, { actor: session(userId), taskId, bodyMd: "No" });
    await expect(as(world.people.guestView)).rejects.toBeInstanceOf(Forbidden);
    await expect(as(world.people.outsider)).rejects.toBeInstanceOf(NotFound);
    expect(await eventState(db)).toEqual(before);
  });

  test("vacío, invisible, demasiado largo o con controles: inválido", async () => {
    const taskId = world.work.tasks.portada.id;
    for (const bodyMd of ["", " \n ", "\u200b", "a".repeat(5001), "a\u0000b", "\u001b[31m"]) {
      await expect(
        createComment(db, { actor: session(world.people.member), taskId, bodyMd }),
      ).rejects.toBeInstanceOf(Invalid);
    }
  });

  test("notifications.mention-without-access-ignored: solo cuenta quien puede comentar en la tarea", async () => {
    const actor = session(world.people.guestComment);
    const { commentId } = await createComment(db, {
      actor,
      taskId: world.work.tasks.portada.id,
      bodyMd: "@owner @guest_edit @guest_view @outsider @no_existe",
    });
    const { owner, guestEdit } = world.people;
    expect((await mentionsOf(commentId)).toSorted()).toEqual([owner, guestEdit].toSorted());
    // El evento nombra a esos dos; ni el texto ni a los demás.
    const payload = await payloadOf(commentId);
    expect((payload as { mentioned: string[] }).mentioned.toSorted()).toEqual(
      [owner, guestEdit].toSorted(),
    );
    const text = JSON.stringify(payload);
    for (const hidden of [world.people.guestView, world.people.outsider, "no_existe"]) {
      expect(text).not.toContain(hidden);
    }
    // Para quien lo lee, uno sin acceso y uno que no existe son lo mismo: texto.
    const { threads } = await listComments(db, { actor, taskId: world.work.tasks.portada.id });
    expect(threads.at(-1)!.mentions).toEqual(["guest_edit", "owner"]);
    // Con grant de tarea, tampoco se le menciona en otra.
    const other = await createComment(db, {
      actor: session(owner),
      taskId: world.work.tasks.texto.id,
      bodyMd: "@guest_comment",
    });
    expect(await mentionsOf(other.commentId)).toEqual([]);
  });

  test("las respuestas son de un nivel, y a un comentario de otra tarea no se responde", async () => {
    const { portada, texto } = world.work.tasks;
    const authorId = world.people.member;
    const actor = session(authorId);
    const root = await addComment(db, { taskId: portada.id, authorId });
    const reply = await createComment(db, {
      actor,
      taskId: portada.id,
      bodyMd: "Uno",
      replyTo: root,
    });
    const nested = await createComment(db, {
      actor,
      taskId: portada.id,
      bodyMd: "Dos",
      replyTo: reply.commentId,
    });
    const rows = await db.select().from(comments).where(eq(comments.parentId, root));
    expect(rows.map(({ id }) => id).toSorted()).toEqual(
      [reply.commentId, nested.commentId].toSorted(),
    );
    for (const replyTo of [root, crypto.randomUUID(), "x"]) {
      await expect(
        createComment(db, { actor, taskId: texto.id, bodyMd: "No", replyTo }),
      ).rejects.toBeInstanceOf(NotFound);
    }
    // Ni saltándose el caso de uso: la base no admite un padre de otra tarea.
    await expect(
      addComment(db, { taskId: texto.id, authorId, parentId: root }).then(() => "guardado"),
    ).rejects.toThrow();
  });

  test("un hilo tiene tope, y en la papelera no se comenta", async () => {
    const { anuncio } = world.work.tasks;
    const authorId = world.people.member;
    const actor = session(authorId);
    const root = await addComment(db, { taskId: anuncio.id, authorId });
    await db.insert(comments).values(
      Array.from({ length: MAX_REPLIES_PER_COMMENT }, () => ({
        taskId: anuncio.id,
        parentId: root,
        authorId,
        bodyMd: "Más",
      })),
    );
    const input = { actor, taskId: anuncio.id, bodyMd: "Otra" };
    await expect(createComment(db, { ...input, replyTo: root })).rejects.toMatchObject({
      reason: "too_many_replies",
    });
    await trashTask(db, { actor, taskId: anuncio.id });
    await expect(createComment(db, input)).rejects.toBeInstanceOf(Conflict);
    // Pero se siguen leyendo.
    expect(await listComments(db, { actor, taskId: anuncio.id })).toMatchObject({
      total: MAX_REPLIES_PER_COMMENT + 1,
      threads: [{ allowed: { edit: false, delete: false } }],
    });
  });
});

describe("con archivos", () => {
  const draft = (uploadedBy: string, taskId = world.work.tasks.portada.id) =>
    addAttachment(db, { workspaceId: world.workspaces.foc, taskId, uploadedBy });
  const commentOf = async (id: string) =>
    (await db.select().from(attachments).where(eq(attachments.id, id)))[0]!.commentId;

  test("los publica con el comentario y salen en la lista", async () => {
    const taskId = world.work.tasks.portada.id;
    const actor = session(world.people.member);
    const files = [await draft(world.people.member), await draft(world.people.member)];
    const ids = files.map(({ id }) => id);
    const { commentId } = await createComment(db, {
      actor,
      taskId,
      bodyMd: "Van dos",
      attachmentIds: [...ids, ids[0]!],
    });
    for (const id of ids) expect(await commentOf(id)).toBe(commentId);
    const { threads } = await listComments(db, {
      actor: session(world.people.guestComment),
      taskId,
    });
    const seen = threads.find((thread) => thread.commentId === commentId)!;
    expect(seen.attachments).toEqual(
      ids.map((attachmentId) => ({
        attachmentId,
        name: "plano.png",
        contentType: "image/png",
        sizeBytes: 10,
      })),
    );
    expect(threads.filter(({ attachments: some }) => some.length > 0)).toHaveLength(1);
  });

  test("idor.attach-foreign-upload: ni ajenos, ni de otra tarea, ni ya publicados, y no se comenta", async () => {
    const taskId = world.work.tasks.portada.id;
    const { member, owner, guestComment } = world.people;
    const mine = await draft(member);
    const published = await draft(member);
    await createComment(db, {
      actor: session(member),
      taskId,
      bodyMd: "Uno",
      attachmentIds: [published.id],
    });
    const before = await eventState(db);
    for (const bad of [
      (await draft(owner)).id,
      (await draft(guestComment)).id,
      (await draft(member, world.work.tasks.boceto.id)).id,
      published.id,
      crypto.randomUUID(),
      "no-es-un-id",
    ]) {
      await expect(
        createComment(db, {
          actor: session(member),
          taskId,
          bodyMd: "No",
          attachmentIds: [mine.id, bad],
        }),
      ).rejects.toMatchObject({ reason: "attachment_gone" });
    }
    expect(await commentOf(mine.id)).toBeNull();
    expect(await eventState(db)).toEqual(before);
  });

  test("diez como mucho, y nunca con un token", async () => {
    const taskId = world.work.tasks.portada.id;
    const { member } = world.people;
    const actor = session(member);
    const attachmentIds = Array.from({ length: 11 }, () => crypto.randomUUID());
    await expect(
      createComment(db, { actor, taskId, bodyMd: "No", attachmentIds }),
    ).rejects.toBeInstanceOf(Invalid);
    const { id } = await draft(member);
    await expect(
      createComment(db, {
        actor: {
          via: "token",
          userId: member,
          activeWorkspaceId: world.workspaces.foc,
          scopes: ["read", "write"],
          onlyWorkspaceId: null,
          tokenId: crypto.randomUUID(),
          client: "cli",
        },
        taskId,
        bodyMd: "No",
        attachmentIds: [id],
      }),
    ).rejects.toBeInstanceOf(Forbidden);
    expect(await commentOf(id)).toBeNull();
  });
});
