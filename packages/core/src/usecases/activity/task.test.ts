// La bitácora de una tarea: quien la puede leer hoy, sin nada de dónde está que no pueda ver.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addAttachment } from "../../../test/attachments";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { withTransaction } from "../define";
import { columns } from "../../db/schema/work";
import { NotFound } from "../../errors";
import { emit } from "../../events/emit";
import { createComment } from "../comments/create";
import { moveTask } from "../tasks/move";
import { setAssignees } from "../tasks/set-assignees";
import { trashTask } from "../tasks/trash";
import { taskActivity } from "./task";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const read = (who: WorldPerson, taskId = "FOC-1") =>
  taskActivity(db, { actor: session(world.people[who]), taskId });

test("por su clave o su id; sin acceso, no existe", async () => {
  const { portada, nomina } = world.work.tasks;
  await setAssignees(db, {
    actor: session(world.people.owner),
    taskId: portada.id,
    userIds: [world.people.member],
  });
  const { entries } = await read("guestComment", portada.id);
  // El título ya se ve en la tarea.
  expect(entries).toMatchObject([
    { kind: "task.assigned", actorName: "owner", details: ["member"], task: null },
  ]);
  expect((await read("guestComment", "foc-1")).entries).toEqual(entries);
  for (const [who, taskId] of [
    ["guestComment", nomina.id],
    ["guestView", "FOC-5"],
    ["outsider", "FOC-1"],
    ["owner", "FOC-999"],
  ] as const) {
    await expect(read(who, taskId)).rejects.toBeInstanceOf(NotFound);
  }
});

test("de un comentario, que lo hubo, nunca su texto", async () => {
  await createComment(db, {
    actor: session(world.people.member),
    taskId: world.work.tasks.portada.id,
    bodyMd: "Esto es privado",
  });
  const list = await read("guestComment");
  expect(list.entries[0]).toMatchObject({ kind: "comment.created", actorName: "member" });
  expect(JSON.stringify(list)).not.toContain("privado");
});

test("quien no abre el tablero solo ve la columna en la que está", async () => {
  const { portada } = world.work.tasks;
  const { active, done } = world.work.boards.tablero.columns;
  const actor = session(world.people.owner);
  await moveTask(db, { actor, taskId: portada.id, columnId: active });
  await moveTask(db, { actor, taskId: portada.id, columnId: done });
  const names = async (who: WorldPerson) =>
    (await read(who)).entries.slice(0, 2).map(({ details }) => details);
  const nameOf = async (id: string) =>
    (await db.select({ name: columns.name }).from(columns).where(eq(columns.id, id)))[0]!.name;
  const [now, earlier] = [await nameOf(done), await nameOf(active)];
  expect(await names("member")).toEqual([[now], [earlier]]);
  expect(await names("guestView")).toEqual([[now], [earlier]]);
  expect(await names("guestComment")).toEqual([[now], []]);
});

test("un archivo sin publicar, solo quien lo subió", async () => {
  const { portada } = world.work.tasks;
  const { id } = await addAttachment(db, {
    workspaceId: world.workspaces.foc,
    taskId: portada.id,
    uploadedBy: world.people.member,
  });
  await withTransaction(db, (tx) =>
    emit(tx, {
      type: "attachment.uploaded",
      workspaceId: world.workspaces.foc,
      projectId: world.resources.project,
      boardId: world.work.boards.tablero.boardId,
      taskId: portada.id,
      actor: { userId: world.people.member, client: "web" },
      payload: { title: "Portada", attachmentId: id },
    }),
  );
  const has = async (who: WorldPerson) =>
    (await read(who)).entries.some(({ kind }) => kind === "attachment.uploaded");
  expect([await has("member"), await has("owner"), await has("guestComment")]).toEqual([
    true,
    false,
    false,
  ]);
});

test("en la papelera se sigue leyendo, como la tarea", async () => {
  const { texto } = world.work.tasks;
  await trashTask(db, { actor: session(world.people.owner), taskId: texto.id });
  expect((await read("guestView", texto.id)).entries[0]).toMatchObject({ kind: "task.trashed" });
});
