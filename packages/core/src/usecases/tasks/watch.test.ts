import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { taskWatchers } from "../../db/schema/comments";
import { Conflict, Forbidden, NotFound } from "../../errors";
import { createTask } from "./create";
import { getTask } from "./get";
import { setAssignees } from "./set-assignees";
import { trashTask } from "./trash";
import { setWatching } from "./watch";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const watchers = async (taskId: string) =>
  (await db.select().from(taskWatchers).where(eq(taskWatchers.taskId, taskId)))
    .map(({ userId }) => userId)
    .toSorted();

test("observar y dejar de observar, con poder leerla; repetirlo no emite", async () => {
  const taskId = world.work.tasks.portada.id;
  const actor = session(world.people.guestView);
  await setWatching(db, { actor, taskId, watching: true });
  expect(await getTask(db, { actor, taskId })).toMatchObject({ watching: true });
  // Es de cada cual.
  expect(await getTask(db, { actor: session(world.people.owner), taskId })).toMatchObject({
    watching: false,
  });
  const before = await eventState(db);
  await setWatching(db, { actor, taskId, watching: true });
  expect(await eventState(db)).toEqual(before);
  await setWatching(db, { actor, taskId, watching: false });
  expect(await watchers(taskId)).toEqual([]);

  await expect(
    setWatching(db, { actor: session(world.people.outsider), taskId, watching: true }),
  ).rejects.toBeInstanceOf(NotFound);
  await expect(
    setWatching(db, {
      actor: {
        via: "token",
        userId: world.people.owner,
        activeWorkspaceId: null,
        scopes: ["read", "write"],
        onlyWorkspaceId: null,
        tokenId: crypto.randomUUID(),
        client: "cli",
      },
      taskId,
      watching: true,
    }),
  ).rejects.toBeInstanceOf(Forbidden);
});

test("la observa sola quien la crea y a quien se asigna; en la papelera solo se deja de observar", async () => {
  const { owner, member } = world.people;
  const actor = session(owner);
  const { taskId } = await createTask(db, {
    actor,
    boardId: world.work.boards.tablero.boardId,
    title: "Nueva",
  });
  expect(await watchers(taskId)).toEqual([owner]);
  await setAssignees(db, { actor, taskId, userIds: [member] });
  expect(await watchers(taskId)).toEqual([owner, member].toSorted());
  // Quitar la asignación no la quita: pudo querer seguirla.
  await setAssignees(db, { actor, taskId, userIds: [] });
  expect(await watchers(taskId)).toEqual([owner, member].toSorted());

  await trashTask(db, { actor, taskId });
  await setWatching(db, { actor: session(member), taskId, watching: false });
  await expect(
    setWatching(db, { actor: session(member), taskId, watching: true }),
  ).rejects.toBeInstanceOf(Conflict);
});
