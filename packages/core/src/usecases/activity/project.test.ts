// La bitácora de un proyecto: quien lo puede leer hoy, y de sus tareas solo las que siguen y puede leer.
// activity.guest-sees-only-granted y activity.purged-hidden-from-guests.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { tasks } from "../../db/schema/work";
import { NotFound } from "../../errors";
import { shareResource } from "../../../test/activity";
import { createTask } from "../tasks/create";
import { transferTask } from "../tasks/transfer";
import { updateTask } from "../tasks/update";
import { projectActivity } from "./project";
import { workspaceActivity } from "./workspace";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const read = (who: WorldPerson, projectId: string = world.resources.project) =>
  projectActivity(db, { actor: session(world.people[who]), projectId });
const titles = async (who: WorldPerson, projectId?: string) =>
  (await read(who, projectId)).entries.map(({ task }) => task?.title);
const create = (title: string, boardId = world.work.boards.tablero.boardId) =>
  createTask(db, { actor: session(world.people.owner), boardId, title });

test("activity.guest-sees-only-granted: solo la de un proyecto que se le compartió", async () => {
  await create("Compartida");
  expect(await titles("guestView")).toEqual(["Compartida"]);
  for (const [who, projectId] of [
    ["guestView", world.spare.focProject],
    // Con un grant de una tarea suya no se abre el proyecto.
    ["guestComment", world.resources.project],
    ["outsider", world.resources.project],
    ["owner", world.spare.otrProject],
    ["owner", crypto.randomUUID()],
  ] as const) {
    await expect(read(who, projectId)).rejects.toBeInstanceOf(NotFound);
  }
});

test("una tarea que pasó a otro proyecto deja de verla quien no lo tiene, también lo de antes", async () => {
  const { taskId } = await create("Viajera");
  await updateTask(db, {
    actor: session(world.people.owner),
    taskId,
    changes: { priority: "high" },
  });
  expect((await titles("guestView")).slice(0, 2)).toEqual(["Viajera", "Viajera"]);
  const { interno } = world.work.boards;
  await transferTask(db, {
    actor: session(world.people.owner),
    taskId,
    boardId: interno.boardId,
    columnId: interno.columns.not_started,
  } as Parameters<typeof transferTask>[1]);
  expect(await titles("guestView")).not.toContain("Viajera");
  // Quien ve los dos la sigue viendo en el que estaba y en el que está.
  expect(await titles("member")).toContain("Viajera");
  expect(await titles("member", world.spare.focProject)).toEqual(["Viajera"]);
});

test("activity.purged-hidden-from-guests: una purgada, solo en la del workspace", async () => {
  const { taskId } = await create("Purgada");
  expect(await titles("guestView")).toContain("Purgada");
  await db.delete(tasks).where(eq(tasks.id, taskId));
  for (const who of ["guestView", "guestEdit", "member"] as const) {
    expect([who, await titles(who)]).toEqual([who, expect.not.arrayContaining(["Purgada"])]);
  }
  const { entries } = await workspaceActivity(db, {
    actor: session(world.people.member),
    workspaceId: world.workspaces.foc,
  });
  expect(entries[0]!.task).toMatchObject({ title: "Purgada", purged: true });
});

test("al quitarle el acceso, deja de existir para él", async () => {
  await shareResource(db, world, { who: "guestEdit", projectId: world.spare.focProject });
  await create("Interna", world.work.boards.interno.boardId);
  expect(await titles("guestEdit", world.spare.focProject)).toContain("Interna");
  await shareResource(db, world, {
    who: "guestEdit",
    projectId: world.spare.focProject,
    revoke: true,
  });
  await expect(read("guestEdit", world.spare.focProject)).rejects.toBeInstanceOf(NotFound);
});
