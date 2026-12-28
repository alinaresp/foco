import { afterAll, beforeAll, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { addAutomation, automationState } from "../../../test/automations";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import type { Actor } from "../../auth/can";
import { member } from "../../db/schema/auth";
import { automations } from "../../db/schema/automations";
import { Conflict, Forbidden, Invalid, NotFound } from "../../errors";
import { deleteAutomation } from "./delete";
import { updateAutomation } from "./update";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const rule = {
  trigger: { type: "task_created" },
  conditions: [],
  actions: [{ type: "comment", template: "Hola" }],
};
const add = (
  createdBy: string | null = world.people.owner,
  projectId: string = world.resources.project,
) => addAutomation(db, { projectId, createdBy, rule });

test("cambia el nombre y la regla; guardar lo mismo no emite; lo ajeno no existe tampoco aquí", async () => {
  const actor = session(world.people.admin);
  const automationId = await add();
  const next = { ...rule, conditions: [{ type: "priority", priority: "high" }] };
  expect(await updateAutomation(db, { actor, automationId, name: " Otra ", rule: next })).toEqual({
    changed: true,
  });
  const [row] = await db.select().from(automations).where(eq(automations.id, automationId));
  expect(row).toMatchObject({ name: "Otra", rule: next, createdBy: world.people.owner });

  const before = await eventState(db);
  expect(
    await updateAutomation(db, { actor, automationId, name: "Otra", rule: next, enabled: true }),
  ).toEqual({ changed: false });
  const foreign = { type: "move", to: { columnId: world.work.boards.interno.columns.done } };
  await expect(
    updateAutomation(db, { actor, automationId, rule: { ...rule, actions: [foreign] } }),
  ).rejects.toBeInstanceOf(NotFound);
  await expect(
    updateAutomation(db, { actor, automationId, rule: { ...rule, actions: [{ type: "purge" }] } }),
  ).rejects.toBeInstanceOf(Invalid);
  expect(await eventState(db)).toEqual(before);
});

test("no se activa la de quien ya no puede actuar en el proyecto", async () => {
  const actor = session(world.people.owner);
  const { admin } = world.people;
  const automationId = await add(admin);
  await db
    .update(automations)
    .set({ enabled: false, paused: true })
    .where(eq(automations.id, automationId));
  const here = and(eq(member.organizationId, world.workspaces.foc), eq(member.userId, admin));
  await db.update(member).set({ role: "guest" }).where(here);
  const activate = (id: string) => updateAutomation(db, { actor, automationId: id, enabled: true });
  const denied = new Conflict("automation_creator_without_access");
  await expect(activate(automationId)).rejects.toEqual(denied);
  // Se puede cambiar, pero sigue en pausa.
  await updateAutomation(db, { actor, automationId, name: "Parada" });
  expect(await automationState(db, automationId)).toEqual({ enabled: false, paused: true });

  await db.update(member).set({ role: "admin" }).where(here);
  await activate(automationId);
  expect(await automationState(db, automationId)).toEqual({ enabled: true, paused: false });

  const orphan = await add(null);
  await updateAutomation(db, { actor, automationId: orphan, enabled: false });
  await expect(activate(orphan)).rejects.toEqual(denied);
});

test("cambiar y borrar: solo owner y admin con sesión; sin acceso, 404", async () => {
  const { people, spare } = world;
  const automationId = await add();
  const both = [
    (actor: Actor, id: string) => updateAutomation(db, { actor, automationId: id, name: "X" }),
    (actor: Actor, id: string) => deleteAutomation(db, { actor, automationId: id }),
  ];
  const foreign = await add(people.outsider, spare.otrProject);
  for (const run of both) {
    for (const actor of [session(people.member), session(people.guestEdit), token(people.owner)]) {
      await expect(run(actor, automationId)).rejects.toBeInstanceOf(Forbidden);
    }
    await expect(run(session(people.outsider), automationId)).rejects.toBeInstanceOf(NotFound);
    for (const id of [foreign, crypto.randomUUID(), "x"]) {
      await expect(run(session(people.owner), id)).rejects.toBeInstanceOf(NotFound);
    }
  }
});
