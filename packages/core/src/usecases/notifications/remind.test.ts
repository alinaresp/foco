// notifications.remind: a cada asignado a su hora, una vez por vencimiento, y solo si aún puede leerla.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { notify } from "../../../test/notifications";
import { user } from "../../db/schema/auth";
import { events } from "../../db/schema/events";
import { grants } from "../../db/schema/grants";
import { notificationPrefs, notifications } from "../../db/schema/notifications";
import { projects, taskAssignees, tasks } from "../../db/schema/work";
import { releaseDueNotices } from "../../notifications/due-release";
import { taskActivity } from "../activity/task";
import { processEvent } from "../events/process";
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

  const list = await listNotifications(db, { actor: session(world.people.member) });
  expect(list.notifications[0]).toMatchObject({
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
  expect(await remind("2026-01-05T10:00:01Z")).toBe(2);
  await db.delete(taskAssignees).where(eq(taskAssignees.userId, world.people.admin));
  const actor = session(world.people.owner);
  await moveTask(db, { actor, taskId: taskId(), columnId: columns.done });
  expect(await told()).toEqual([]);
  await moveTask(db, { actor, taskId: taskId(), columnId: columns.active });
  expect(await remind("2026-01-05T10:00:02Z")).toBe(1);
  expect(await told()).toEqual(["member"]);
});

test("por email, solo a quien lo activó y mientras siga sirviendo", async () => {
  await assign("member");
  await zone("member", "UTC");
  await remind("2026-01-05T10:00:00Z");
  const now = Temporal.Instant.from("2026-01-05T10:00:00Z");
  const notificationId = (await notify(db, "task.due_soon", now)).get(world.people.member)!;
  const email = (at = now) => notificationEmail(db, { notificationId, now: at });
  expect(await email()).toBeNull();
  await db
    .insert(notificationPrefs)
    .values({ userId: world.people.member, kind: "due_soon", email: true });
  expect(await email()).toMatchObject({ kind: "due_soon" });
  // Ya es su día, o vence otro.
  expect(await email(Temporal.Instant.from("2026-01-06T00:00:00Z"))).toBeNull();
  await due("2026-01-20");
  expect(await email()).toBeNull();
  await due("2026-01-06");
  await db.delete(taskAssignees);
  expect(await email()).toBeNull();
});

test("repetir el job de un aviso que se soltó no avisa dos veces ni suelta el nuevo", async () => {
  const { columns } = world.work.boards.tablero;
  const actor = session(world.people.owner);
  const now = Temporal.Instant.from("2026-01-05T10:00:00Z");
  await assign("member");
  await zone("member", "UTC");
  await remind("2026-01-05T10:00:00Z");
  const [first] = await db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.type, "task.due_soon"));
  const eventId = first!.id;
  const again = async () => {
    await processEvent(db, { eventId, now });
    await releaseDueNotices(db, { eventId });
  };
  await moveTask(db, { actor, taskId: taskId(), columnId: columns.done });
  await again();
  await moveTask(db, { actor, taskId: taskId(), columnId: columns.active });
  expect(await remind("2026-01-05T10:01:00Z")).toBe(1);
  await again();
  expect(await db.$count(notifications, eq(notifications.kind, "due_soon"))).toBe(0);
  expect(await remind("2026-01-05T10:02:00Z")).toBe(0);
  expect(await told()).toEqual(["member"]);
  await again();
  expect(await db.$count(notifications, eq(notifications.kind, "due_soon"))).toBe(1);
});

test("con el proyecto archivado al procesarlo no se avisa, y al volver, sí", async () => {
  await assign("member");
  await zone("member", "UTC");
  await remind("2026-01-05T10:00:00Z");
  await db.update(projects).set({ archivedAt: "2026-01-05T10:00:00Z" });
  expect(await told()).toEqual([]);
  await db.update(projects).set({ archivedAt: null });
  expect(await remind("2026-01-05T10:02:00Z")).toBe(1);
});
