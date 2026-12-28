// notifications.remind: a cada asignado a su hora, una vez por vencimiento, y solo si aún puede leerla.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { notify } from "../../../test/notifications";
import { user } from "../../db/schema/auth";
import { grants } from "../../db/schema/grants";
import { notificationPrefs } from "../../db/schema/notifications";
import { taskAssignees, tasks } from "../../db/schema/work";
import { taskActivity } from "../activity/task";
import { moveTask } from "../tasks/move";
import { notificationEmail } from "./email";
import { listNotifications } from "./list";
import { remindDue } from "./remind";

let db: TestDb;
let world: World;
beforeEach(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  await db.delete(taskAssignees);
  await due("2026-01-06");
});
afterEach(() => db.close());

const taskId = () => world.work.tasks.portada.id;
const due = (dueDate: string, dueTime: string | null = null) =>
  db.update(tasks).set({ dueDate, dueTime }).where(eq(tasks.id, taskId()));
const assign = (...people: WorldPerson[]) =>
  db
    .insert(taskAssignees)
    .values(people.map((who) => ({ taskId: taskId(), userId: world.people[who] })));
const zone = (who: WorldPerson, timezone: string) =>
  db.update(user).set({ timezone }).where(eq(user.id, world.people[who]));
const remind = (at: string) => remindDue(db, { taskId: taskId(), now: Temporal.Instant.from(at) });
const nameOf = (id: string) => Object.entries(world.people).find(([, one]) => one === id)![0];
/** A quién se avisa al procesarlo a esa hora. */
const told = async (at = "2026-01-05T10:00:00Z") =>
  [...(await notify(db, "task.due_soon", Temporal.Instant.from(at))).keys()].map(nameOf).toSorted();

test("dates.today-uses-account-timezone: dos asignados en zonas distintas, cada uno a su hora", async () => {
  await zone("admin", "Asia/Tokyo");
  await zone("member", "America/Los_Angeles");
  await assign("admin", "member");
  expect(await remind("2026-01-04T23:59:00Z")).toBe(0);
  expect(await remind("2026-01-05T00:00:00Z")).toBe(1);
  expect(await told("2026-01-05T00:00:01Z")).toEqual(["admin"]);
  expect(await remind("2026-01-05T16:59:00Z")).toBe(0);
  expect(await remind("2026-01-05T17:00:00Z")).toBe(1);
  expect(await told("2026-01-05T17:00:01Z")).toEqual(["member"]);
  expect(await remind("2026-01-05T17:01:00Z")).toBe(0);

  const { notifications } = await listNotifications(db, { actor: session(world.people.member) });
  expect(notifications[0]).toMatchObject({
    kind: "due_soon",
    actorName: null,
    client: "system",
    resource: { type: "task", title: "Portada" },
  });
  // Es cosa de quien lo recibe: no sale en la actividad de la tarea.
  const { entries } = await taskActivity(db, {
    actor: session(world.people.owner),
    taskId: taskId(),
  });
  expect(entries.map(({ kind }) => String(kind))).not.toContain("task.due_soon");
});

test("cambiar el vencimiento vuelve a avisar; volver al de antes, no", async () => {
  await assign("member");
  await zone("member", "UTC");
  expect(await remind("2026-01-05T10:00:00Z")).toBe(1);
  await due("2026-01-20");
  expect(await remind("2026-01-05T10:01:00Z")).toBe(0);
  await due("2026-01-06");
  expect(await remind("2026-01-05T10:02:00Z")).toBe(0);
  // Se avisa de otro mientras este sigue cerca, y se vuelve a él.
  await due("2026-01-06", "08:00");
  expect(await remind("2026-01-05T10:03:00Z")).toBe(1);
  await due("2026-01-06");
  expect(await remind("2026-01-05T10:04:00Z")).toBe(0);
  await due("2026-01-20");
  expect(await remind("2026-01-19T09:00:00Z")).toBe(1);
});

test("procesado cuando ya es su día, no se avisa", async () => {
  await assign("member", "admin");
  await zone("member", "UTC");
  await zone("admin", "America/Los_Angeles");
  await remind("2026-01-05T18:00:00Z");
  expect(await told("2026-01-06T00:00:00Z")).toEqual(["admin"]);
});

test("terminada antes de crear el aviso y reabierta, se avisa; a quien no la lee, no se insiste", async () => {
  const { columns } = world.work.boards.tablero;
  const actor = session(world.people.owner);
  await assign("member", "guestEdit");
  for (const who of ["member", "guestEdit"] as const) await zone(who, "UTC");
  await db.delete(grants).where(eq(grants.userId, world.people.guestEdit));
  expect(await remind("2026-01-05T10:00:00Z")).toBe(2);
  await moveTask(db, { actor, taskId: taskId(), columnId: columns.done });
  expect(await told()).toEqual([]);
  await moveTask(db, { actor, taskId: taskId(), columnId: columns.active });
  expect(await remind("2026-01-05T10:01:00Z")).toBe(1);
  expect(await told()).toEqual(["member"]);
  expect(await remind("2026-01-05T10:02:00Z")).toBe(0);
});

test("notifications.no-leak-to-guest: un guest que perdió el acceso no recibe el aviso", async () => {
  await assign("guestEdit", "member");
  for (const who of ["guestEdit", "member"] as const) await zone(who, "UTC");
  await db.delete(grants).where(eq(grants.userId, world.people.guestEdit));
  await remind("2026-01-05T10:00:00Z");
  expect(await told()).toEqual(["member"]);
});

test("si al crear el aviso ya se terminó, vence otro día o dejó de ser suya, no se avisa", async () => {
  const { columns } = world.work.boards.tablero;
  await assign("member", "admin");
  for (const who of ["member", "admin"] as const) await zone(who, "UTC");
  await remind("2026-01-05T10:00:00Z");
  await due("2026-01-07");
  expect(await told()).toEqual([]);
  await due("2026-01-06");
  await db.delete(taskAssignees).where(eq(taskAssignees.userId, world.people.admin));
  const actor = session(world.people.owner);
  await moveTask(db, { actor, taskId: taskId(), columnId: columns.done });
  expect(await told()).toEqual([]);
  await moveTask(db, { actor, taskId: taskId(), columnId: columns.active });
  expect(await told()).toEqual(["member"]);
});

test("por email, solo a quien lo activó", async () => {
  await assign("member");
  await zone("member", "UTC");
  await remind("2026-01-05T10:00:00Z");
  const notificationId = (
    await notify(db, "task.due_soon", Temporal.Instant.from("2026-01-05T10:00:00Z"))
  ).get(world.people.member)!;
  expect(await notificationEmail(db, { notificationId })).toBeNull();
  await db
    .insert(notificationPrefs)
    .values({ userId: world.people.member, kind: "due_soon", email: true });
  expect(await notificationEmail(db, { notificationId })).toMatchObject({ kind: "due_soon" });
});
