import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { bytes, PNG, tempStorage } from "../../test/attachments";
import { createTestDb, type TestDb } from "../../test/db";
import { eventState } from "../../test/events";
import { createWorld, type World } from "../../test/fixtures/world";
import { session, token } from "../../test/invitations";
import type { Actor } from "../auth/can";
import type { Db } from "../db/client";
import { attachmentRemovals, attachments } from "../db/schema/attachments";
import { Conflict, Forbidden, Invalid, NotFound } from "../errors";
import { ATTACHMENT_MAX_BYTES } from "../schemas/attachment";
import { archiveProject } from "../usecases/projects/archive";
import { unarchiveProject } from "../usecases/projects/unarchive";
import { trashTask } from "../usecases/tasks/trash";
import { UNKNOWN_TYPE, uploadAttachment } from "./upload";

const MB = 1024 * 1024;
let db: TestDb;
let world: World;
let temp: Awaited<ReturnType<typeof tempStorage>>;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
beforeEach(async () => {
  await temp?.remove();
  temp = await tempStorage();
  await db.delete(attachments);
  await db.delete(attachmentRemovals);
});
afterAll(async () => {
  await temp.remove();
  await db.close();
});

const upload = (
  body: AsyncIterable<Uint8Array>,
  options: {
    actor?: Actor;
    taskId?: string;
    name?: string;
    declaredBytes?: number | null;
    quotaBytes?: number;
    db?: Db;
  } = {},
) =>
  uploadAttachment(
    { db: options.db ?? db, storage: temp.storage, quotaBytes: options.quotaBytes ?? 100 * MB },
    {
      actor: options.actor ?? session(world.people.guestComment),
      taskId: options.taskId ?? world.work.tasks.portada.id,
      name: options.name ?? "plano.png",
      declaredBytes: options.declaredBytes ?? null,
      body,
    },
  );

/** Rechazada sin leer nada del cuerpo, sin archivo, fila ni evento. */
async function refused(run: (body: AsyncIterable<Uint8Array>) => Promise<unknown>) {
  const before = await eventState(db);
  let read = false;
  async function* body() {
    read = true;
    yield PNG;
  }
  const error = await run(body()).catch((e: unknown) => e);
  expect(read).toBe(false);
  await nothingLeft(before);
  return error;
}
async function nothingLeft(before: Awaited<ReturnType<typeof eventState>>) {
  expect(await temp.files()).toEqual([]);
  expect(await db.select().from(attachments)).toEqual([]);
  expect(await eventState(db)).toEqual(before);
}

test("quien puede comentar sube un archivo; queda sin comentario y con su tipo real", async () => {
  const done = await upload(bytes(PNG.subarray(0, 5), PNG.subarray(5)));
  expect(done).toMatchObject({
    name: "plano.png",
    contentType: "image/png",
    sizeBytes: PNG.length,
  });
  const [row] = await db.select().from(attachments).where(eq(attachments.id, done.attachmentId));
  expect(row).toMatchObject({
    workspaceId: world.workspaces.foc,
    taskId: world.work.tasks.portada.id,
    uploadedBy: world.people.guestComment,
    commentId: null,
  });
  expect(await temp.files()).toEqual([row!.storageKey]);
});

test("attachments.upload-requires-comment-level: con `view`, sin acceso o sin cuenta, nada", async () => {
  const { guestView, outsider, guestComment, member } = world.people;
  const cases: [Actor, string, typeof Forbidden | typeof NotFound][] = [
    [session(guestView), world.work.tasks.portada.id, Forbidden],
    [session(outsider), world.work.tasks.portada.id, NotFound],
    [session(guestComment), world.work.tasks.texto.id, NotFound],
    [session(member), "0190a000-0000-7000-8000-00000000dead", NotFound],
    [session(member), "../../etc", NotFound],
    [{ ...token(member), scopes: ["read"] } as Actor, world.work.tasks.portada.id, Forbidden],
    [{ via: "system" }, world.work.tasks.portada.id, Forbidden],
  ];
  for (const [actor, taskId, kind] of cases) {
    expect(await refused((body) => upload(body, { actor, taskId }))).toBeInstanceOf(kind);
    // Quien no puede recibe lo mismo aunque el tamaño tampoco valga.
    const declaredBytes = 100 * MB;
    expect(await refused((body) => upload(body, { actor, taskId, declaredBytes }))).toBeInstanceOf(
      kind,
    );
  }
});

test("ni en la papelera ni en un proyecto archivado", async () => {
  const actor = session(world.people.member);
  const owner = session(world.people.owner);
  const projectId = world.spare.focProject;
  const taskId = world.work.tasks.nomina.id;
  await archiveProject(db, { actor: owner, projectId });
  expect(await refused((body) => upload(body, { actor, taskId }))).toMatchObject({
    reason: "project_archived",
  });
  await unarchiveProject(db, { actor: owner, projectId });
  await trashTask(db, { actor, taskId });
  expect(await refused((body) => upload(body, { actor, taskId }))).toMatchObject({
    reason: "task_trashed",
  });
});

test("attachments.mime-spoofing: cuenta el contenido, no la extensión", async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`;
  const cases: [string, Uint8Array | string, string][] = [
    ["foto.png", "<!doctype html><script>alert(1)</script>", UNKNOWN_TYPE],
    ["foto.png", svg, UNKNOWN_TYPE],
    ["pagina.html", PNG, "image/png"],
    ["x.png", "a", UNKNOWN_TYPE],
    // Cabeceras de un formato sin lo que debería seguir.
    ["roto.png", PNG.subarray(0, 12), UNKNOWN_TYPE],
    ["roto.zip", "PK\u0003\u0004", "application/zip"],
    ["doc.pdf", "%PDF-1.7\n", "application/pdf"],
  ];
  for (const [name, content, type] of cases) {
    const { contentType } = await upload(bytes(content), { name });
    if (name === "roto.png") expect(["image/png", UNKNOWN_TYPE]).toContain(contentType);
    else expect([name, contentType]).toEqual([name, type]);
  }
});

test("attachments.oversize-declared-vs-real: se corta al pasar de 25 MB, diga lo que diga", async () => {
  const before = await eventState(db);
  let sent = 0;
  async function* endless() {
    for (; sent < 100 * MB; sent += MB) yield new Uint8Array(MB);
  }
  for (const declaredBytes of [MB, null]) {
    sent = 0;
    const error = await upload(endless(), { declaredBytes }).catch((e: unknown) => e);
    expect(error).toMatchObject({ reason: "attachment_too_large" });
    expect(sent).toBe(ATTACHMENT_MAX_BYTES);
    await nothingLeft(before);
  }
  const declared = await refused((body) => upload(body, { declaredBytes: 25 * MB + 1 }));
  expect(declared).toMatchObject({ reason: "attachment_too_large" });

  const exact = await upload(bytes(new Uint8Array(ATTACHMENT_MAX_BYTES)));
  expect(exact.sizeBytes).toBe(ATTACHMENT_MAX_BYTES);
});

test("vacío, sin nombre o cortado a mitad: no queda nada", async () => {
  const before = await eventState(db);
  await expect(upload(bytes())).rejects.toMatchObject({ reason: "attachment_empty" });
  await nothingLeft(before);
  expect(await refused((body) => upload(body, { name: ".." }))).toBeInstanceOf(Invalid);
  async function* gone() {
    yield PNG;
    throw new Error("se fue");
  }
  await expect(upload(gone())).rejects.toThrow("se fue");
  await nothingLeft(before);
});

test("attachments.filename-path-traversal: la clave de almacenamiento ignora el nombre", async () => {
  const { attachmentId, name } = await upload(bytes(PNG), { name: "../../etc/passwd" });
  expect(name).toBe("passwd");
  const [row] = await db.select().from(attachments).where(eq(attachments.id, attachmentId));
  expect(await temp.files()).toEqual([row!.storageKey]);
  expect(row!.storageKey).toMatch(/^[0-9a-f-]{36}$/);
});

test("attachments.quota-exceeded: lo declarado, lo real y lo borrado que aún ocupa", async () => {
  const quotaBytes = 1_000;
  const before = await eventState(db);
  const declared = await refused((body) => upload(body, { quotaBytes, declaredBytes: 1_001 }));
  expect(declared).toBeInstanceOf(Conflict);
  expect(declared).toMatchObject({ reason: "attachments_quota" });
  await expect(upload(bytes(new Uint8Array(1_001)), { quotaBytes })).rejects.toMatchObject({
    reason: "attachments_quota",
  });
  // Sin decir cuánto mide, se corta en lo que queda.
  let sent = 0;
  async function* endless() {
    for (; sent < 100; sent += 1) yield new Uint8Array(300);
  }
  await expect(upload(endless(), { quotaBytes })).rejects.toMatchObject({
    reason: "attachments_quota",
  });
  expect(sent).toBe(3);
  await nothingLeft(before);

  await upload(bytes(new Uint8Array(600)), { quotaBytes });
  await upload(bytes(new Uint8Array(400)), { quotaBytes });
  await expect(upload(bytes("a"), { quotaBytes })).rejects.toMatchObject({
    reason: "attachments_quota",
  });
  // Borrar la fila no libera nada hasta que se vaya el archivo.
  await db.delete(attachments);
  expect(await db.select().from(attachmentRemovals)).toHaveLength(2);
  await expect(upload(bytes("a"), { quotaBytes })).rejects.toMatchObject({
    reason: "attachments_quota",
  });
  await db.delete(attachmentRemovals);
  await upload(bytes("a"), { quotaBytes });
});

test("si pierde el acceso mientras sube, se rechaza y el archivo se borra", async () => {
  const before = await eventState(db);
  const { grants } = await import("../db/schema/grants");
  const [grant] = await db
    .select()
    .from(grants)
    .where(eq(grants.userId, world.people.guestComment));
  async function* revoked() {
    yield PNG;
    await db.delete(grants).where(eq(grants.id, grant!.id));
  }
  await expect(upload(revoked())).rejects.toBeInstanceOf(NotFound);
  await nothingLeft(before);
  await db.insert(grants).values(grant!);
});

test("D41: si no se sabe si la fila se guardó, el archivo se conserva", async () => {
  // La base confirma, pero la respuesta se pierde.
  const flaky = new Proxy(db, {
    get(target, key, receiver) {
      if (key !== "transaction") return Reflect.get(target, key, receiver) as unknown;
      return async (run: never, config: { accessMode?: string }) => {
        const result = await target.transaction(run, config as never);
        if (config.accessMode !== "read only") throw new Error("conexión perdida");
        return result;
      };
    },
  }) as unknown as Db;
  await expect(upload(bytes(PNG), { db: flaky })).rejects.toThrow("conexión perdida");
  const [row] = await db.select().from(attachments);
  expect(await temp.files()).toEqual([row!.storageKey]);
});
