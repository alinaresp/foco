// «Observadas con actividad reciente»: trash.hidden-everywhere y activity.guest-sees-only-granted en este
// grupo de Mis tareas.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { addTask } from "../../../test/work";
import { taskWatchers } from "../../db/schema/comments";
import { grants } from "../../db/schema/grants";
import { projects } from "../../db/schema/work";
import { NotFound } from "../../errors";
import { createComment } from "../comments/create";
import { startFocus } from "../focus/start";
import { moveTask } from "./move";
import { restoreTask } from "./restore";
import { setAssignees } from "./set-assignees";
import { trashTask } from "./trash";
import { watchedTasks } from "./watched";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const read = (who: WorldPerson) =>
  watchedTasks(db, { actor: session(world.people[who]), workspaceId: world.workspaces.foc });
const titles = async (who: WorldPerson) => (await read(who)).tasks.map(({ title }) => title);
async function add(title: string, watchers: WorldPerson[]) {
  const { boardId, columns } = world.work.boards.tablero;
  const { id } = await addTask(db, {
    workspaceId: world.workspaces.foc,
    boardId,
    columnId: columns.not_started,
    title,
  });
  for (const who of watchers) {
    await db.insert(taskWatchers).values({ taskId: id, userId: world.people[who] });
  }
  return id;
}
const comment = (taskId: string, who: WorldPerson = "owner") =>
  createComment(db, { actor: session(world.people[who]), taskId, bodyMd: "Hola" });
const forget = () => db.delete(taskWatchers);

test("lo último que hizo otra persona, lo más reciente primero", async () => {
  const quiet = await add("Callada", ["member"]);
  const old = await add("Primera", ["member"]);
  const fresh = await add("Segunda", ["member"]);
  await add("Ajena", []);
  await comment(old);
  await comment(fresh);
  const { done } = world.work.boards.tablero.columns;
  await moveTask(db, { actor: session(world.people.admin), taskId: old, columnId: done });
  // Lo propio no cuenta: ni aparece por ello ni tapa lo que hizo otra persona.
  await comment(quiet, "member");
  await comment(fresh, "member");
  // Ni el foco de nadie.
  await startFocus(db, { actor: session(world.people.owner), kind: "focus", taskId: fresh });
  expect((await read("member")).tasks).toMatchObject([
    { title: "Primera", last: { kind: "task.moved", actorName: "admin", automatic: false } },
    { title: "Segunda", last: { kind: "comment.created", actorName: "owner", automatic: false } },
  ]);
  await expect(read("outsider")).rejects.toBeInstanceOf(NotFound);
  await forget();
});

test("ni las asignadas a quien mira, ni recolocarla en su columna, ni lo de hace más de siete días", async () => {
  const mine = await add("Asignada", ["member"]);
  await setAssignees(db, {
    actor: session(world.people.owner),
    taskId: mine,
    userIds: [world.people.member],
  });
  const still = await add("Recolocada", ["member"]);
  const { not_started: column } = world.work.boards.tablero.columns;
  await moveTask(db, {
    actor: session(world.people.owner),
    taskId: still,
    columnId: column,
    afterTaskId: null,
  });
  const past = await add("Antigua", ["member"]);
  await db.execute(sql`INSERT INTO events (workspace_id, project_id, task_id, type, actor_id, actor_client,
      payload, created_at)
    VALUES (${world.workspaces.foc}, ${world.resources.project}, ${past}, 'comment.deleted',
      ${world.people.owner}, 'web',
      ${JSON.stringify({ title: "Antigua", commentId: crypto.randomUUID(), parentId: null })}::jsonb,
      now() - interval '8 days')`);
  expect(await titles("member")).toEqual([]);
  await comment(past);
  expect(await titles("member")).toEqual(["Antigua"]);
  await forget();
});

test("trash.hidden-everywhere: ni en la papelera ni en un proyecto archivado", async () => {
  const taskId = await add("Con vaivén", ["member"]);
  await comment(taskId);
  expect(await titles("member")).toEqual(["Con vaivén"]);
  await trashTask(db, { actor: session(world.people.owner), taskId });
  expect(await titles("member")).toEqual([]);
  await restoreTask(db, { actor: session(world.people.owner), taskId });
  const inProject = eq(projects.id, world.resources.project);
  await db
    .update(projects)
    .set({ archivedAt: sql`now()` })
    .where(inProject);
  expect(await titles("member")).toEqual([]);
  await db.update(projects).set({ archivedAt: null }).where(inProject);
  expect(await titles("member")).toEqual(["Con vaivén"]);
  await forget();
});

test("activity.guest-sees-only-granted: a un guest, solo lo que hoy puede leer aunque la observe", async () => {
  const taskId = await add("Compartida", ["guestView", "guestComment"]);
  await comment(taskId);
  // Con un grant de otra tarea no se ve esta.
  expect(await titles("guestView")).toEqual(["Compartida"]);
  expect(await titles("guestComment")).toEqual([]);
  await db
    .delete(grants)
    .where(
      and(
        inArray(grants.userId, [world.people.guestView]),
        eq(grants.resourceId, world.resources.project),
      ),
    );
  expect(await titles("guestView")).toEqual([]);
});
