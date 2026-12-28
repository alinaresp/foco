import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addAutomation } from "../../../test/automations";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { projects } from "../../db/schema/work";
import { Forbidden, NotFound } from "../../errors";
import type { AutomationRule } from "../../schemas/automation";
import { listAutomations } from "./list";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const rule: AutomationRule = {
  trigger: { type: "task_created" },
  conditions: [],
  actions: [{ type: "comment", template: "Hola" }],
};

test("las del workspace, por proyecto y sin las de uno archivado; una que no se entiende, sin regla", async () => {
  const { people, resources, spare, workspaces } = world;
  const add = (projectId: string, name: string, saved: unknown = rule) =>
    addAutomation(db, { projectId, createdBy: null, name, rule: saved });
  await add(resources.project, "Primera");
  await add(resources.project, "Rota", { ...rule, actions: [{ type: "purge" }] });
  await add(spare.focProject, "Interna");
  await add(spare.otrProject, "Ajena");
  const listed = async () => {
    const actor = session(people.admin);
    const { automations } = await listAutomations(db, { actor, workspaceId: workspaces.foc });
    return automations.map(({ name, rule: saved, creatorName }) => [name, saved, creatorName]);
  };
  expect(await listed()).toEqual([
    ["Interna", rule, null],
    ["Primera", rule, null],
    ["Rota", null, null],
  ]);
  await db
    .update(projects)
    .set({ archivedAt: "2026-01-01T00:00:00Z" })
    .where(eq(projects.id, spare.focProject));
  expect((await listed()).map(([name]) => name)).toEqual(["Primera", "Rota"]);
});

test("solo owner y admin con sesión; un workspace ajeno no existe", async () => {
  const { people, workspaces } = world;
  const list = (actor: ReturnType<typeof session>, workspaceId = workspaces.foc) =>
    listAutomations(db, { actor, workspaceId });
  for (const actor of [session(people.member), session(people.guestEdit), token(people.owner)]) {
    await expect(list(actor)).rejects.toBeInstanceOf(Forbidden);
  }
  await expect(list(session(people.outsider))).rejects.toBeInstanceOf(NotFound);
  await expect(list(session(people.owner), workspaces.otr)).rejects.toBeInstanceOf(NotFound);
  await expect(list(session(people.owner), "x")).rejects.toBeInstanceOf(NotFound);
});
