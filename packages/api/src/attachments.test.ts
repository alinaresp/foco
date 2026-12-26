// Adjuntos por HTTP (TRD §12): lo que llega y sale por la ruta. Las reglas de la subida, en
// core/src/attachments/upload.test.ts.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createLogger, createSessionLimiter } from "@foco/core";
import { Writable } from "node:stream";
import { addComment } from "../../core/test/comments";
import { PNG, publishAttachment, tempStorage } from "../../core/test/attachments";
import { createTestDb, type TestDb } from "../../core/test/db";
import { createWorld, type World } from "../../core/test/fixtures/world";
import { createAttachmentHandlers, disposition, MAX_PARALLEL_UPLOADS } from "./attachments";

const APP = "http://foco.test";
let db: TestDb;
let world: World;
let temp: Awaited<ReturnType<typeof tempStorage>>;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  temp = await tempStorage();
});
afterAll(async () => {
  await temp.remove();
  await db.close();
});

type Body = ConstructorParameters<typeof Response>[0];
const quiet = new Writable({ write: (_chunk, _encoding, done) => done() });
const handlers = (points = 600) =>
  createAttachmentHandlers({
    db,
    appUrl: APP,
    readSession: async (headers) => {
      const userId = headers.get("x-test-user");
      return userId === null ? null : { sessionId: userId, userId, activeWorkspaceId: null };
    },
    limiter: createSessionLimiter({ points, durationSeconds: 60 }),
    log: createLogger({ service: "test", level: "silent" }, quiet),
    storage: temp.storage,
    quotaBytes: 200 * 1024 * 1024,
  });

function post(body: Body, headers: Record<string, string> = {}, task?: string) {
  const id = task ?? world.work.tasks.portada.id;
  return new Request(`${APP}/api/attachments?task=${id}`, {
    method: "POST",
    headers: {
      "x-test-user": world.people.member,
      "x-foco-file-name": "plano.png",
      ...headers,
    },
    body,
    duplex: "half",
  } as RequestInit);
}
const get = (as: string | null) =>
  new Request(`${APP}/api/attachments/x`, {
    headers: as === null ? {} : { "x-test-user": as },
  });
type Failure = { error: { message: string; data: Record<string, unknown> } };
const failure = async (response: Response) => ((await response.json()) as Failure).error;

async function uploaded(content: Body, name: string) {
  const response = await handlers().upload(
    post(content, { "x-foco-file-name": encodeURIComponent(name) }),
  );
  expect(response.status).toBe(201);
  return (await response.json()) as { attachmentId: string; name: string; contentType: string };
}

test("sube y descarga lo mismo, sin caché y encerrado", async () => {
  const { attachmentId, name } = await uploaded(PNG, "Plano ñ.png");
  expect(name).toBe("Plano ñ.png");
  const response = await handlers().download(get(world.people.member), attachmentId);
  expect(response.status).toBe(200);
  expect(Object.fromEntries(response.headers)).toMatchObject({
    "content-type": "image/png",
    "content-length": String(PNG.length),
    "content-disposition": `inline; filename="Plano _.png"; filename*=UTF-8''Plano%20%C3%B1.png`,
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
  });
  expect(Buffer.from(await response.arrayBuffer()).equals(Buffer.from(PNG))).toBe(true);
});

test("attachments.svg-and-html-never-inline y mime-spoofing: siempre como archivo, sin decir su tipo", async () => {
  const cases = [
    [`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>`, "dibujo.svg"],
    [`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>`, "dibujo.svg"],
    ["<!doctype html><script>alert(1)</script>", "foto.png"],
    ["%PDF-1.7\n", "doc.pdf"],
  ] as const;
  for (const [content, name] of cases) {
    const { attachmentId } = await uploaded(content, name);
    const response = await handlers().download(get(world.people.member), attachmentId);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toStartWith("attachment;");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(await response.text()).toBe(content);
  }
});

test("un nombre hostil no sale de su cabecera", () => {
  expect(disposition("attachment", `a"; x=\\ 'ñ%.html`)).toBe(
    `attachment; filename="a_; x=_ '__.html"; filename*=UTF-8''a%22%3B%20x%3D%5C%20%27%C3%B1%25.html`,
  );
});

test("sin sesión, con token o desde otro origen, nada", async () => {
  const { upload, download } = handlers();
  const { attachmentId } = await uploaded(PNG, "a.png");
  const bare = new Request(`${APP}/api/attachments`, { method: "POST", body: PNG });
  expect((await upload(bare)).status).toBe(401);
  expect((await download(get(null), attachmentId)).status).toBe(401);
  const byToken = await upload(post(PNG, { authorization: "Bearer foco_pat_x" }));
  expect(byToken.status).toBe(403);
  expect((await failure(byToken)).data["reason"]).toBe("session_only");
  const before = await temp.files();
  for (const origin of ["https://malo.test", "null"]) {
    expect((await upload(post(PNG, { cookie: "a=1", origin }))).status).toBe(403);
  }
  expect((await upload(post(PNG, { cookie: "a=1" }))).status).toBe(403);
  expect(await temp.files()).toEqual(before);
  expect((await upload(post(PNG, { cookie: "a=1", origin: APP }))).status).toBe(201);
});

test("attachments.download-requires-read y upload-requires-comment-level, por HTTP", async () => {
  const { attachmentId } = await uploaded(PNG, "a.png");
  const commentId = await addComment(db, {
    taskId: world.work.tasks.portada.id,
    authorId: world.people.member,
  });
  await publishAttachment(db, attachmentId, commentId);
  const { upload, download } = handlers();
  expect((await download(get(world.people.guestView), attachmentId)).status).toBe(200);
  const foreign = await download(get(world.people.outsider), attachmentId);
  const missing = await download(get(world.people.outsider), "no-existe");
  expect([foreign.status, missing.status]).toEqual([404, 404]);
  const [a, b] = [await failure(foreign), await failure(missing)];
  expect({ ...a.data, requestId: "" }).toEqual({ ...b.data, requestId: "" });
  expect(foreign.headers.get("content-disposition")).toBeNull();
  const as = (user: string) => upload(post(PNG, { "x-test-user": user }));
  expect((await as(world.people.guestView)).status).toBe(403);
  expect((await as(world.people.outsider)).status).toBe(404);
});

test("attachments.oversize-declared-vs-real: 413 con su motivo, sin leer lo que sobra", async () => {
  let sent = 0;
  const endless = () =>
    new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 100) controller.close();
        else controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
  const before = await temp.files();
  for (const declared of ["1048576", "104857600"]) {
    sent = 0;
    const response = await handlers().upload(post(endless(), { "content-length": declared }));
    expect(response.status).toBe(413);
    expect(await failure(response)).toMatchObject({
      data: { code: "PAYLOAD_TOO_LARGE", reason: "attachment_too_large" },
    });
    expect(sent).toBeLessThan(30);
  }
  expect(await temp.files()).toEqual(before);
});

test("una conexión cortada a mitad no es un fallo del servidor ni deja nada", async () => {
  const before = await temp.files();
  const broken = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(PNG);
    },
    pull(controller) {
      controller.error(new Error("aborted"));
    },
  });
  const response = await handlers().upload(post(broken));
  expect(response.status).toBe(400);
  expect((await failure(response)).data["reason"]).toBe("attachment_interrupted");
  expect(await temp.files()).toEqual(before);
});

test("subidas a la vez por cuenta y cupo de la sesión", async () => {
  const { upload } = handlers();
  let release = () => {};
  const open = new Promise<void>((resolve) => (release = resolve));
  const slow = () =>
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        await open;
        controller.enqueue(PNG);
        controller.close();
      },
    });
  const running = Array.from({ length: MAX_PARALLEL_UPLOADS }, () => upload(post(slow())));
  await Bun.sleep(50);
  expect((await upload(post(PNG))).status).toBe(429);
  expect((await upload(post(PNG, { "x-test-user": world.people.owner }))).status).toBe(201);
  release();
  expect((await Promise.all(running)).map(({ status }) => status)).toEqual([201, 201, 201]);
  expect((await upload(post(PNG))).status).toBe(201);

  const limited = handlers(1);
  expect((await limited.upload(post(PNG))).status).toBe(201);
  expect((await limited.upload(post(PNG))).status).toBe(429);
});
