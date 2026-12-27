import { afterAll, beforeAll, expect, test } from "bun:test";
import { addAutomation } from "../../../test/automations";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { NotFound } from "../../errors";
import { deleteAutomation } from "./delete";
import { listAutomations } from "./list";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

// Quién puede, en update.test.ts.
test("borra esa y no las demás; una segunda vez ya no existe", async () => {
  const actor = session(world.people.admin);
  const add = (name: string) =>
    addAutomation(db, {
      projectId: world.resources.project,
      createdBy: world.people.owner,
      name,
      rule: {
        trigger: { type: "task_created" },
        conditions: [],
        actions: [{ type: "comment", template: "Hola" }],
      },
    });
  const automationId = await add("Una");
  await add("Otra");
  await deleteAutomation(db, { actor, automationId });
  const { automations } = await listAutomations(db, { actor, workspaceId: world.workspaces.foc });
  expect(automations.map(({ name }) => name)).toEqual(["Otra"]);
  await expect(deleteAutomation(db, { actor, automationId })).rejects.toBeInstanceOf(NotFound);
});
