// Crear la siguiente: qué lleva, cuándo no toca, y una sola vez aunque se repita o cambie la hora.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import type { Actor } from "../../auth/can";
import { grants } from "../../db/schema/grants";
import { user } from "../../db/schema/auth";
import { recurrences } from "../../db/schema/recurrences";
import { columns as columnTable, projects, tasks } from "../../db/schema/work";
import { addChecklistItem } from "../checklists/add-item";
import { createChecklist } from "../checklists/create";
import { createField } from "../fields/create";
import { setField } from "../fields/set";
import { addTag } from "../tasks/add-tag";
import { createTag } from "../tags/create";
import { createTask } from "../tasks/create";
import { getTask } from "../tasks/get";
import { moveTask } from "../tasks/move";
import { setAssignees } from "../tasks/set-assignees";
import { trashTask } from "../tasks/trash";
import { dueRecurrences } from "./due";
import { runRecurrence } from "./run";
import { setRecurrence } from "./set";

let db: TestDb;
let world: World;
let actor: Actor;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  actor = session(world.people.owner);
});
afterAll(() => db.close());
beforeEach(() => db.delete(recurrences));

const at = (text: string) => Temporal.Instant.from(text);
const newTask = async (fields: Partial<Parameters<typeof createTask>[1]> = {}) =>
  (
    await createTask(db, {
      actor,
      boardId: world.work.boards.tablero.boardId,
      title: "Informe",
      ...fields,
    })
  ).taskId;
async function repeated(taskId: string, rrule: string, mode: "done" | "date", now: string) {
  await setRecurrence(db, { actor, taskId, rrule, mode, now: at(now) });
  const [row] = await db.select().from(recurrences).where(eq(recurrences.taskId, taskId));
  return row!.id;
}
const finish = (taskId: string) =>
  moveTask(db, { actor, taskId, columnId: world.work.boards.tablero.columns.done });
const get = (taskId: string) => getTask(db, { actor, taskId });

test("lleva todo lo que la define, en la primera columna y con las fechas a la misma distancia", async () => {
  const taskId = await newTask({
    descriptionMd: "Cifras de la semana",
    priority: "high",
    startDate: "2026-01-02",
    startTime: "09:00",
    dueDate: "2026-01-05",
    dueTime: "18:30",
    estimateMinutes: 30,
  });
  const workspaceId = world.workspaces.foc;
  const { tagId } = await createTag(db, { actor, workspaceId, name: "semanal" });
  await addTag(db, { actor, taskId, tagId });
  const { fieldId } = await createField(db, {
    actor,
    projectId: world.resources.project,
    name: "Cliente",
    type: "text",
  });
  // Un texto que parece un número sigue siendo texto.
  await setField(db, { actor, taskId, fieldId, value: "123" });
  const { checklistId } = await createChecklist(db, { actor, taskId, name: "Pasos" });
  await addChecklistItem(db, { actor, taskId, checklistId, text: "Pedir datos" });
  await addChecklistItem(db, { actor, taskId, checklistId, text: "Enviar" });
  await db.execute(sql`UPDATE checklist_items SET done = true`);
  const { member, guestEdit } = world.people;
  await setAssignees(db, { actor, taskId, userIds: [member, guestEdit] });
  await createTask(db, {
    actor,
    boardId: world.work.boards.tablero.boardId,
    parentId: taskId,
    title: "Suelta",
  });
  await db.delete(grants).where(eq(grants.userId, guestEdit));

  const recurrenceId = await repeated(taskId, "FREQ=WEEKLY", "done", "2026-01-05T12:00:00Z");
  const now = at("2026-01-22T12:00:00Z");
  // Sin terminar no toca.
  expect(await runRecurrence(db, { recurrenceId, now })).toBeNull();
  await finish(taskId);
  const nextId = (await runRecurrence(db, { recurrenceId, now }))!;
  const next = await get(nextId);
  expect(next).toMatchObject({
    title: "Informe",
    descriptionMd: "Cifras de la semana",
    priority: "high",
    startDate: "2026-01-23",
    startTime: "09:00",
    dueDate: "2026-01-26",
    dueTime: "18:30",
    estimateMinutes: 30,
    column: { category: "not_started" },
    tags: [{ name: "semanal" }],
    subtasks: [],
    recurrence: { mode: "done", rule: { freq: "WEEKLY", weekdays: ["MO"] } },
  });
  expect(next.fields.find((field) => field.fieldId === fieldId)?.value).toBe("123");
  expect(next.checklists).toEqual([
    {
      checklistId: expect.any(String),
      name: "Pasos",
      items: [
        { itemId: expect.any(String), text: "Pedir datos", done: false },
        { itemId: expect.any(String), text: "Enviar", done: false },
      ],
    },
  ]);
  // Quien perdió el acceso no sigue asignado.
  expect(next.assignees.map(({ userId }) => userId)).toEqual([member]);
  expect((await get(taskId)).recurrence).toBeNull();
});

test("recurrence.tick-creates-once: repetirla no crea otra", async () => {
  const taskId = await newTask({ dueDate: "2026-01-05" });
  const recurrenceId = await repeated(taskId, "FREQ=DAILY", "done", "2026-01-05T12:00:00Z");
  await finish(taskId);
  const now = at("2026-01-05T13:00:00Z");
  const before = await db.$count(tasks);
  expect(await runRecurrence(db, { recurrenceId, now })).toBeString();
  for (let i = 0; i < 3; i++) expect(await runRecurrence(db, { recurrenceId, now })).toBeNull();
  // Reabrir la anterior y volver a terminarla, tampoco.
  await moveTask(db, { actor, taskId, columnId: world.work.boards.tablero.columns.active });
  await finish(taskId);
  expect(await dueRecurrences(db, { now })).toEqual([]);
  expect(await db.$count(tasks)).toBe(before + 1);
});

test("recurrence.dst-double-fire: una al día, aunque la medianoche falte o se repita", async () => {
  // En Santiago falta la medianoche del 6 de septiembre de 2026; en La Habana se repite la del 1 de noviembre.
  for (const [timezone, from, days] of [
    ["America/Santiago", "2026-09-03", 6],
    ["America/Havana", "2026-10-30", 5],
  ] as const) {
    await db.delete(recurrences);
    await db.update(user).set({ timezone }).where(eq(user.id, world.people.owner));
    const first = Temporal.PlainDate.from(from);
    const taskId = await newTask({ dueDate: from });
    const start = first.toZonedDateTime(timezone).toInstant();
    const recurrenceId = await repeated(taskId, "FREQ=DAILY", "date", start.toString());
    const made: string[] = [];
    // Un tic cada media hora, de principio a fin.
    const end = first.add({ days }).toZonedDateTime(timezone).toInstant();
    for (let now = start; Temporal.Instant.compare(now, end) < 0; now = now.add({ minutes: 30 })) {
      if ((await dueRecurrences(db, { now })).length === 0) continue;
      const id = (await runRecurrence(db, { recurrenceId, now }))!;
      const { dueDate } = await get(id);
      made.push(dueDate!);
      expect(now.toZonedDateTimeISO(timezone).toPlainDate().toString()).toBe(dueDate!);
    }
    const expected = Array.from({ length: days - 1 }, (_, i) =>
      first.add({ days: i + 1 }).toString(),
    );
    expect(made).toEqual(expected);
  }
  await db.update(user).set({ timezone: "UTC" }).where(eq(user.id, world.people.owner));
});

test("en su fecha, tras días parado, solo la última; sin fechas, la nueva vence el día que toca", async () => {
  const taskId = await newTask();
  const recurrenceId = await repeated(taskId, "FREQ=DAILY", "date", "2026-01-05T12:00:00Z");
  const now = at("2026-01-09T12:00:00Z");
  const nextId = (await runRecurrence(db, { recurrenceId, now }))!;
  expect(await get(nextId)).toMatchObject({ startDate: null, dueDate: "2026-01-09" });
  expect(await runRecurrence(db, { recurrenceId, now })).toBeNull();
});

test("no crea nada desde la papelera ni desde un proyecto archivado, y sigue al volver", async () => {
  const taskId = await newTask({ startDate: "2026-01-05" });
  const recurrenceId = await repeated(taskId, "FREQ=DAILY", "date", "2026-01-05T12:00:00Z");
  const now = at("2026-01-06T12:00:00Z");
  await trashTask(db, { actor, taskId });
  expect(await runRecurrence(db, { recurrenceId, now })).toBeNull();
  await db.update(tasks).set({ deletedAt: null }).where(eq(tasks.id, taskId));
  const archived = (archivedAt: string | null) =>
    db.update(projects).set({ archivedAt }).where(eq(projects.id, world.resources.project));
  await archived("2026-01-06T00:00:00Z");
  expect(await runRecurrence(db, { recurrenceId, now })).toBeNull();
  await archived(null);
  const nextId = (await runRecurrence(db, { recurrenceId, now }))!;
  expect(await get(nextId)).toMatchObject({ startDate: "2026-01-06", dueDate: null });
});

test("recurrence.self-finishing-loop: si cada una nace terminada, no crea más de diez al día", async () => {
  let taskId = await newTask({ dueDate: "2026-01-05" });
  const recurrenceId = await repeated(taskId, "FREQ=DAILY", "done", "2026-01-05T12:00:00Z");
  const now = at("2026-01-05T13:00:00Z");
  let made = 0;
  for (let i = 0; i < 15; i++) {
    await finish(taskId);
    const next = await runRecurrence(db, { recurrenceId, now });
    if (next === null) break;
    taskId = next;
    made++;
  }
  expect(made).toBe(10);
  expect(await runRecurrence(db, { recurrenceId, now: at("2026-01-06T00:00:00Z") })).toBeString();
  // Un tablero en el que todo está terminado no tiene dónde dejarla.
  await db.update(columnTable).set({ category: "done" });
  expect(await runRecurrence(db, { recurrenceId, now: at("2026-01-07T00:00:00Z") })).toBeNull();
});
