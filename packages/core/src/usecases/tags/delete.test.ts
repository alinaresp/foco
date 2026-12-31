// tag.delete-removes-everywhere: borrarlo lo quita de todas sus tareas, y solo de ellas.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { tags, tasks, taskTags } from "../../db/schema/work";
import { Conflict, Forbidden, NotFound } from "../../errors";
import { getTask } from "../tasks/get";
import { trashTask } from "../tasks/trash";
import { deleteTag } from "./delete";
import { tagUsage } from "./usage";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

async function addTag(name: string, workspaceId = world.workspaces.foc) {
  const [row] = await db.insert(tags).values({ workspaceId, name }).returning({ id: tags.id });
  return row!.id;
}
const put = (tagId: string, taskIds: readonly string[]) =>
  db
    .insert(taskTags)
    .values(taskIds.map((taskId) => ({ taskId, tagId, workspaceId: world.workspaces.foc })));

test("tag.delete-removes-everywhere: se va de todas sus tareas, también de la papelera, y los demás se quedan", async () => {
  const { portada, texto, nomina } = world.work.tasks;
  const actor = session(world.people.admin);
  const tagId = await addTag("fuera");
  const kept = await addTag("dentro");
  await put(tagId, [portada.id, texto.id, nomina.id]);
  await put(kept, [portada.id]);
  await trashTask(db, { actor, taskId: nomina.id });
  expect(await tagUsage(db, { actor, tagId })).toEqual({ tasks: 3 });
  expect(await tagUsage(db, { actor, tagId: kept })).toEqual({ tasks: 1 });
  const before = await db.$count(tasks);

  const input = { actor, tagId, name: "fuera", tasks: 3 };
  await expectEmits(db, deleteTag, input, ["tag.deleted"]);
  expect(await db.select().from(taskTags).where(eq(taskTags.tagId, tagId))).toEqual([]);
  expect(await db.$count(taskTags, eq(taskTags.tagId, kept))).toBe(1);
  expect(await db.$count(tasks)).toBe(before);
  const task = await getTask(db, { actor, taskId: portada.id });
  const names = [...task.tags, ...task.options.tags].map(({ name }) => name);
  expect(names).toContain("dentro");
  expect(names).not.toContain("fuera");
  await expect(deleteTag(db, input)).rejects.toBeInstanceOf(NotFound);
  await expect(tagUsage(db, { actor, tagId })).rejects.toBeInstanceOf(NotFound);
});

test("solo owner y admin, nunca con un token; quien no ve los tags no sabe que existe", async () => {
  const tagId = await addTag("permisos");
  await put(tagId, [world.resources.task]);
  const theirs = await addTag("permisos", world.workspaces.otr);
  const before = await eventState(db);
  const { member, owner, outsider, guestView, guestComment, guestEdit } = world.people;
  for (const [actor, id, error] of [
    [session(member), tagId, Forbidden],
    [token(owner), tagId, Forbidden],
    [session(guestView), tagId, NotFound],
    [session(guestComment), tagId, NotFound],
    [session(guestEdit), tagId, NotFound],
    [session(outsider), tagId, NotFound],
    [session(owner), theirs, NotFound],
    [session(owner), crypto.randomUUID(), NotFound],
    [session(owner), "x", NotFound],
  ] as const) {
    const remove = deleteTag(db, { actor, tagId: id, name: "permisos", tasks: 1 });
    await expect(remove).rejects.toBeInstanceOf(error);
    await expect(tagUsage(db, { actor, tagId: id })).rejects.toBeInstanceOf(error);
  }
  // Ni lo que hace Foco solo.
  const alone = deleteTag(db, { actor: { via: "system" }, tagId, name: "permisos", tasks: 1 });
  await expect(alone).rejects.toBeInstanceOf(Forbidden);
  expect(await eventState(db)).toEqual(before);
  expect(await db.$count(taskTags, eq(taskTags.tagId, tagId))).toBe(1);
});

test("solo con el nombre que se confirmó", async () => {
  const actor = session(world.people.owner);
  const tagId = await addTag("antes");
  await db.update(tags).set({ name: "después" }).where(eq(tags.id, tagId));
  const before = await eventState(db);
  const attempt = deleteTag(db, { actor, tagId, name: "antes", tasks: 0 });
  await expect(attempt).rejects.toBeInstanceOf(Conflict);
  await expect(attempt).rejects.toMatchObject({ reason: "tag_renamed" });
  expect(await eventState(db)).toEqual(before);
  await deleteTag(db, { actor, tagId, name: "después", tasks: 0 });
});

test("si se ha puesto en más tareas de las que se dijeron, se vuelve a preguntar; en menos, no", async () => {
  const actor = session(world.people.owner);
  const { portada, texto } = world.work.tasks;
  const tagId = await addTag("crece");
  await put(tagId, [portada.id, texto.id]);
  const before = await eventState(db);
  const attempt = deleteTag(db, { actor, tagId, name: "crece", tasks: 1 });
  await expect(attempt).rejects.toBeInstanceOf(Conflict);
  await expect(attempt).rejects.toMatchObject({ reason: "tag_spread" });
  expect(await eventState(db)).toEqual(before);
  expect(await tagUsage(db, { actor, tagId })).toEqual({ tasks: 2 });
  await deleteTag(db, { actor, tagId, name: "crece", tasks: 5 });
});
