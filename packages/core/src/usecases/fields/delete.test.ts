import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { addField, addFieldValue } from "../../../test/fields";
import { createWorld, SPARE_RESOURCES, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { customFieldValues } from "../../db/schema/fields";
import { Forbidden, NotFound } from "../../errors";
import { deleteField } from "./delete";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("el admin lo borra, con sus valores en todas las tareas", async () => {
  const { fieldId } = await addField(db, { projectId: world.resources.project });
  await addFieldValue(db, { taskId: world.work.tasks.portada.id, fieldId, value: "Algo" });
  const input = { actor: session(world.people.admin), fieldId };
  await expectEmits(db, deleteField, input, ["field.deleted"]);
  expect(
    await db.select().from(customFieldValues).where(eq(customFieldValues.fieldId, fieldId)),
  ).toEqual([]);
  await expect(deleteField(db, input)).rejects.toBeInstanceOf(NotFound);
});

test("solo owner y admin, nunca con un token; uno ajeno no existe", async () => {
  const { fieldId } = await addField(db, { projectId: world.resources.project });
  const theirs = await addField(db, { projectId: SPARE_RESOURCES.otrProject });
  const before = await eventState(db);
  for (const actor of [
    session(world.people.member),
    session(world.people.guestEdit),
    token(world.people.owner),
  ]) {
    await expect(deleteField(db, { actor, fieldId })).rejects.toBeInstanceOf(Forbidden);
  }
  for (const [actor, id] of [
    [session(world.people.outsider), fieldId],
    [session(world.people.owner), theirs.fieldId],
  ] as const) {
    await expect(deleteField(db, { actor, fieldId: id })).rejects.toBeInstanceOf(NotFound);
  }
  expect(await eventState(db)).toEqual(before);
});
