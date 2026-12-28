// Repetir una tarea: quién puede, con qué regla y desde qué fecha.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import type { Actor } from "../../auth/can";
import { user } from "../../db/schema/auth";
import { recurrences } from "../../db/schema/recurrences";
import { addTask } from "../../../test/work";
import { getTask } from "../tasks/get";
import { clearRecurrence } from "./clear";
import { setRecurrence } from "./set";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const now = Temporal.Instant.from("2026-01-22T12:00:00Z");
const set = (actor: Actor, taskId: string, rrule = "FREQ=WEEKLY", mode: "done" | "date" = "done") =>
  setRecurrence(db, { actor, taskId, rrule, mode, now });
const stored = async (taskId: string) =>
  (await db.select().from(recurrences).where(eq(recurrences.taskId, taskId)))[0];
const newTask = async (dates: { startDate?: string; dueDate?: string } = {}) => {
  const { boardId, columns } = world.work.boards.tablero;
  const { id } = await addTask(db, {
    workspaceId: world.workspaces.foc,
    boardId,
    columnId: columns.active,
    ...dates,
  });
  return id;
};

test("recurrence.rejects-bombs: no se guarda una regla abusiva ni una que no da ninguna fecha", async () => {
  const actor = session(world.people.member);
  const taskId = await newTask({ dueDate: "2026-02-10" });
  for (const rrule of ["FREQ=SECONDLY", "FREQ=DAILY;COUNT=99999999", "FREQ=DAILY;INTERVAL=0"]) {
    await expect(set(actor, taskId, rrule)).rejects.toMatchObject({ reason: "recurrence_invalid" });
  }
  await expect(set(actor, taskId, "FREQ=DAILY", "siempre" as "done")).rejects.toMatchObject({
    reason: "recurrence_invalid",
  });
  await expect(set(actor, taskId, "FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=30")).rejects.toMatchObject({
    reason: "recurrence_never",
  });
  expect(await stored(taskId)).toBeUndefined();
});

test("quien solo tiene un grant de la tarea la cambia, pero no la repite; quien no la ve, tampoco", async () => {
  const { portada, boceto } = world.work.tasks;
  await expect(set(session(world.people.guestView), portada.id)).rejects.toMatchObject({
    name: "Forbidden",
  });
  await expect(set(session(world.people.guestComment), portada.id)).rejects.toMatchObject({
    name: "Forbidden",
  });
  await expect(set(session(world.people.outsider), portada.id)).rejects.toMatchObject({
    name: "NotFound",
  });
  await expect(set(session(world.people.member), boceto.id)).rejects.toMatchObject({
    reason: "recurrence_subtask",
  });
  await set(session(world.people.guestEdit), portada.id);
  const seen = await getTask(db, { actor: session(world.people.guestView), taskId: portada.id });
  expect(seen.recurrence?.rule.freq).toBe("WEEKLY");
  expect(seen.allowed.repeat).toBe(false);
});

test("parte del vencimiento, del inicio o de hoy en la zona de la cuenta", async () => {
  const actor = session(world.people.member);
  const due = await newTask({ startDate: "2026-01-01", dueDate: "2026-01-05" });
  await set(actor, due);
  expect(await stored(due)).toMatchObject({
    rule: "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO",
    occurrenceDate: "2026-01-05",
    nextDate: "2026-01-26",
  });
  const start = await newTask({ startDate: "2026-01-20" });
  await set(actor, start, "FREQ=MONTHLY");
  expect(await stored(start)).toMatchObject({
    rule: "FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=20",
    nextDate: "2026-02-20",
  });
  await db
    .update(user)
    .set({ timezone: "Pacific/Kiritimati" })
    .where(eq(user.id, world.people.member));
  const none = await newTask();
  await set(actor, none, "FREQ=DAILY", "date");
  // Allí ya es día 23.
  expect(await stored(none)).toMatchObject({
    occurrenceDate: "2026-01-23",
    nextDate: "2026-01-24",
  });
  // Cambiarla no crea otra serie.
  await set(actor, none, "FREQ=YEARLY", "done");
  expect(await db.$count(recurrences, eq(recurrences.taskId, none))).toBe(1);
});

test("cambiar o quitar una serie que ya no está en la tarea se rechaza, y no empieza otra", async () => {
  const actor = session(world.people.member);
  const [taskId, next] = [await newTask(), await newTask()];
  await set(actor, taskId, "FREQ=DAILY");
  const { seriesId } = (await getTask(db, { actor, taskId })).recurrence!;
  const change = (id: string | null) =>
    setRecurrence(db, { actor, taskId, rrule: "FREQ=YEARLY", mode: "done", now, seriesId: id });
  const changed = { reason: "recurrence_changed" };
  // Otra persona la puso mientras se rellenaba el formulario.
  await expect(change(null)).rejects.toMatchObject(changed);
  await change(seriesId);
  // Se crea la siguiente: la serie pasa a ella.
  await db.update(recurrences).set({ taskId: next }).where(eq(recurrences.taskId, taskId));
  await expect(change(seriesId)).rejects.toMatchObject(changed);
  await expect(clearRecurrence(db, { actor, taskId, seriesId })).rejects.toMatchObject(changed);
  expect(await stored(taskId)).toBeUndefined();
  await clearRecurrence(db, { actor, taskId: next, seriesId });
  expect(await stored(next)).toBeUndefined();
});

test("la fecha de la siguiente es la del día de quien la puso, no la de quien mira", async () => {
  const zone = (who: "owner" | "member", timezone: string) =>
    db.update(user).set({ timezone }).where(eq(user.id, world.people[who]));
  await zone("owner", "Pacific/Kiritimati");
  await zone("member", "UTC");
  const taskId = await newTask({ dueDate: "2026-01-20" });
  await set(session(world.people.owner), taskId, "FREQ=DAILY");
  // Para `owner` ya es 23, y hoy aún no ha pasado; para quien mira, 22.
  const { recurrence } = await getTask(db, { actor: session(world.people.member), taskId, now });
  expect(recurrence?.nextDate).toBe("2026-01-23");
});
