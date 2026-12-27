// A quién se avisa de lo que hace una regla, y cómo se cuenta (PRD DP-26 y DP-27): nadie aparece como
// autor de lo que hizo una regla, tampoco quien la creó.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { addAutomation, lastEvent } from "../../test/automations";
import { createTestDb, type TestDb } from "../../test/db";
import { createWorld, type World, type WorldPerson } from "../../test/fixtures/world";
import { session } from "../../test/invitations";
import { notify } from "../../test/notifications";
import { member } from "../db/schema/auth";
import { taskActivity } from "../usecases/activity/task";
import { workspaceActivity } from "../usecases/activity/workspace";
import { runAutomation } from "../usecases/automations/run";
import { notificationEmail } from "../usecases/notifications/email";
import { listNotifications } from "../usecases/notifications/list";
import { moveTask } from "../usecases/tasks/move";
import { setWatching } from "../usecases/tasks/watch";
import { watchedTasks } from "../usecases/tasks/watched";

let db: TestDb;
let world: World;
beforeEach(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterEach(() => db.close());

const as = (who: WorldPerson) => session(world.people[who]);
const nameOf = (id: string) => Object.entries(world.people).find(([, one]) => one === id)![0];
/** Mueve «Portada» y ejecuta una regla de `admin` con esas acciones. */
async function run(actions: object[]) {
  const taskId = world.work.tasks.portada.id;
  const automationId = await addAutomation(db, {
    projectId: world.resources.project,
    createdBy: world.people.admin,
    name: "Secreta",
    rule: { trigger: { type: "column_changed", to: null }, conditions: [], actions },
  });
  await moveTask(db, {
    actor: as("owner"),
    taskId,
    columnId: world.work.boards.tablero.columns.active,
  });
  await runAutomation(db, { automationId, eventId: await lastEvent(db, "task.moved") });
  return taskId;
}
const told = async (type: string) => [...(await notify(db, type)).keys()].map(nameOf).toSorted();
const latest = async (who: WorldPerson) =>
  (await listNotifications(db, { actor: as(who) })).notifications[0];

test("comentar: se avisa también a quien creó la regla, y firma «Automatización»", async () => {
  const taskId = world.work.tasks.portada.id;
  for (const who of ["admin", "member"] as const) {
    await setWatching(db, { actor: as(who), taskId, watching: true });
  }
  await run([{ type: "comment", template: "Hola, @guest_view" }]);
  // La mención es de quien puede comentar: ese guest solo mira.
  const notices = await notify(db, "comment.created");
  expect([...notices.keys()].map(nameOf).toSorted()).toEqual(["admin", "member"]);
  for (const who of ["admin", "member"] as const) {
    expect(await latest(who)).toMatchObject({
      kind: "comment",
      actorName: null,
      client: "automation",
    });
  }
  const { entries } = await taskActivity(db, { actor: as("member"), taskId });
  expect(entries[0]).toMatchObject({
    kind: "comment.created",
    actorName: null,
    client: "automation",
  });
  // Que se ejecutó no tapa lo que hizo, ni se le cuenta a nadie.
  const { tasks } = await watchedTasks(db, {
    actor: as("admin"),
    workspaceId: world.workspaces.foc,
  });
  expect(tasks).toMatchObject([
    { last: { kind: "comment.created", actorName: null, client: "automation" } },
  ]);
  const all = await workspaceActivity(db, {
    actor: as("owner"),
    workspaceId: world.workspaces.foc,
  });
  expect(JSON.stringify(all)).not.toContain("Secreta");
});

test("notificar: a los elegidos y asignados que pueden leerla al avisar, y sin email si no lo piden", async () => {
  const { member: person, admin, guestView } = world.people;
  await run([
    { type: "assign", userIds: [person] },
    { type: "notify", userIds: [admin, guestView], assignees: true },
  ]);
  await db.delete(member).where(eq(member.userId, guestView));
  const notices = await notify(db, "automation.notified");
  expect([...notices.keys()].map(nameOf).toSorted()).toEqual(["admin", "member"]);
  expect(await latest("member")).toMatchObject({
    kind: "automation",
    actorName: null,
    client: "automation",
    resource: { type: "task", title: "Portada" },
  });
  expect(await notificationEmail(db, { notificationId: notices.get(person)! })).toBeNull();
});

test("la pausa se avisa a quien gestiona las reglas, y deja de verse al dejar de hacerlo", async () => {
  const role = (who: WorldPerson, to: string) =>
    db
      .update(member)
      .set({ role: to })
      .where(
        and(eq(member.organizationId, world.workspaces.foc), eq(member.userId, world.people[who])),
      );
  await role("member", "admin");
  await role("admin", "guest");
  await run([{ type: "comment", template: "Hola" }]);
  expect(await told("automation.paused")).toEqual(["member", "owner"]);
  expect(await latest("member")).toMatchObject({
    kind: "automation_paused",
    actorName: null,
    client: "system",
    resource: { type: "project", name: "Producto" },
  });
  await role("member", "member");
  expect(await latest("member")).toBeUndefined();
  expect(await latest("owner")).toMatchObject({ kind: "automation_paused" });
});
