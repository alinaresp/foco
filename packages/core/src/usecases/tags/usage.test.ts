// En cuántas tareas está un tag, para quien puede borrarlo.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { tags, taskTags } from "../../db/schema/work";
import { Forbidden, NotFound } from "../../errors";
import { archiveProject } from "../projects/archive";
import { trashTask } from "../tasks/trash";
import { tagUsage } from "./usage";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

async function addTag(name: string, taskIds: readonly string[]) {
  const workspaceId = world.workspaces.foc;
  const [row] = await db.insert(tags).values({ workspaceId, name }).returning({ id: tags.id });
  const tagId = row!.id;
  if (taskIds.length > 0) {
    await db.insert(taskTags).values(taskIds.map((taskId) => ({ taskId, tagId, workspaceId })));
  }
  return tagId;
}

test("cuenta también las de la papelera y las de un proyecto archivado", async () => {
  const actor = session(world.people.admin);
  const { portada, texto, nomina } = world.work.tasks;
  const tagId = await addTag("contado", [portada.id, texto.id, nomina.id]);
  const unused = await addTag("sin usar", []);
  await trashTask(db, { actor, taskId: texto.id });
  await archiveProject(db, { actor, projectId: world.resources.project });
  expect(await tagUsage(db, { actor, tagId })).toEqual({ tasks: 3 });
  expect(await tagUsage(db, { actor, tagId: unused })).toEqual({ tasks: 0 });
});

test("solo a owner y admin, con sesión", async () => {
  const tagId = await addTag("de todos", []);
  const { owner, admin, member, guestEdit, outsider } = world.people;
  for (const who of [owner, admin]) {
    expect(await tagUsage(db, { actor: session(who), tagId })).toEqual({ tasks: 0 });
  }
  for (const [actor, error] of [
    [session(member), Forbidden],
    [token(owner), Forbidden],
    [session(guestEdit), NotFound],
    [session(outsider), NotFound],
  ] as const) {
    await expect(tagUsage(db, { actor, tagId })).rejects.toBeInstanceOf(error);
  }
});
