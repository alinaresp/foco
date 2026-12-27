import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { addField } from "../../../test/fields";
import { createWorld, SPARE_RESOURCES, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { NotFound } from "../../errors";
import { listFields } from "./list";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("quien lee el proyecto los ve, y solo owner y admin pueden cambiarlos", async () => {
  const projectId = world.resources.project;
  const { fieldId } = await addField(db, { projectId, name: "Cliente" });
  await addField(db, { projectId: SPARE_RESOURCES.focProject, name: "De otro proyecto" });
  for (const [who, manage] of [
    ["owner", true],
    ["admin", true],
    ["member", false],
    ["guestEdit", false],
  ] as const) {
    expect(await listFields(db, { actor: session(world.people[who]), projectId })).toEqual({
      fields: [{ fieldId, name: "Cliente", type: "text", options: [] }],
      allowed: { manage },
    });
  }
});

test("un proyecto ajeno o que no le han compartido no existe", async () => {
  for (const [who, projectId] of [
    ["owner", SPARE_RESOURCES.otrProject],
    ["guestEdit", SPARE_RESOURCES.focProject],
    ["outsider", world.resources.project],
  ] as const) {
    await expect(
      listFields(db, { actor: session(world.people[who]), projectId }),
    ).rejects.toBeInstanceOf(NotFound);
  }
});
