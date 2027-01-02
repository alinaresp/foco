// Los valores de los campos personalizados: qué admite cada tipo, quién los pone y qué pasa con ellos
// cuando la tarea cambia de proyecto (DP-24).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, pgFailure, SQLSTATE, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { addField } from "../../../test/fields";
import { createWorld, SPARE_RESOURCES, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { addBoard, addTask } from "../../../test/work";
import { customFieldValues } from "../../db/schema/fields";
import { grants } from "../../db/schema/grants";
import { projects, tasks, taskAssignees } from "../../db/schema/work";
import { Forbidden, Invalid, NotFound } from "../../errors";
import type { FieldType, FieldValue } from "../../schemas/field";
import { taskActivity } from "../activity/task";
import { getTask } from "../tasks/get";
import { transferTask } from "../tasks/transfer";
import { setField } from "./set";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const owner = () => session(world.people.owner);
const portada = () => world.work.tasks.portada.id;
const valueOf = async (fieldId: string, taskId = portada()) =>
  (await getTask(db, { actor: owner(), taskId })).fields.find((f) => f.fieldId === fieldId)?.value;

test("cada tipo guarda y devuelve lo suyo tal cual, y null lo quita", async () => {
  const projectId = world.resources.project;
  const list = await addField(db, { projectId, type: "select", options: ["Uno", "Dos"] });
  const cases: [FieldType, FieldValue[]][] = [
    // Textos que parecen otra cosa: siguen siendo textos.
    ["text", ["Librería Sol", "123", "true", "null", '"x"', '{"a":1}']],
    ["number", [12.5, 0, -3, 1_000_000_000_000]],
    ["date", ["2026-12-31"]],
    ["checkbox", [true, false]],
  ];
  const all = [
    ...(await Promise.all(
      cases.map(async ([type, values]) => ({
        ...(await addField(db, { projectId, type })),
        values,
      })),
    )),
    { ...list, values: list.optionIds as FieldValue[] },
  ];
  const actor = session(world.people.member);
  for (const { fieldId, values } of all) {
    expect(await valueOf(fieldId)).toBeNull();
    for (const value of values) {
      const input = { actor, taskId: portada(), fieldId, value };
      await expectEmits(db, setField, input, ["task.field_changed"]);
      expect(await valueOf(fieldId)).toBe(value);
      const before = await eventState(db);
      expect(await setField(db, input)).toBeUndefined();
      expect(await eventState(db)).toEqual(before);
    }
    await setField(db, { actor, taskId: portada(), fieldId, value: null });
    expect(await valueOf(fieldId)).toBeNull();
    const before = await eventState(db);
    await setField(db, { actor, taskId: portada(), fieldId, value: null });
    expect(await eventState(db)).toEqual(before);
  }
});

test("fields.type-tampering: un valor de otro tipo u opción inexistente no se guarda ni se convierte", async () => {
  const projectId = world.resources.project;
  const other = await addField(db, { projectId, type: "select", options: ["De otro campo"] });
  const wrong: [FieldType, unknown[]][] = [
    ["text", [3, true, "", "  ", "\u202Eabc", "a\u0000b", "\uD800", "a".repeat(501), ["x"], {}]],
    ["number", ["3", true, Number.NaN, Number.POSITIVE_INFINITY, 1e300, -1e13, 1e-13, [1]]],
    ["date", ["31/12/2026", "2026-02-30", "0000-01-01", "2026-12-31T10:00", 20261231, true]],
    ["checkbox", ["true", 1, 0, "", {}]],
    ["select", ["Uno", "", other.optionIds[0], crypto.randomUUID(), 0, true]],
  ];
  for (const [type, values] of wrong) {
    const { fieldId } = await addField(db, {
      projectId,
      type,
      ...(type === "select" ? { options: ["Uno"] } : {}),
    });
    const before = await eventState(db);
    for (const value of values) {
      const attempt = setField(db, {
        actor: owner(),
        taskId: portada(),
        fieldId,
        value: value as FieldValue,
      });
      await expect(attempt).rejects.toBeInstanceOf(Invalid);
      await expect(attempt).rejects.toMatchObject({ reason: "field_value_invalid" });
    }
    expect(await valueOf(fieldId)).toBeNull();
    expect(await eventState(db)).toEqual(before);
  }
});

test("fields.type-tampering: el campo de otro proyecto, propio o ajeno, no existe", async () => {
  const before = await eventState(db);
  const here = await addField(db, { projectId: world.resources.project });
  const spare = await addField(db, { projectId: SPARE_RESOURCES.focProject });
  const theirs = await addField(db, { projectId: SPARE_RESOURCES.otrProject });
  for (const fieldId of [spare.fieldId, theirs.fieldId, crypto.randomUUID(), "nada"]) {
    for (const value of ["x", null, 3]) {
      await expect(
        setField(db, { actor: owner(), taskId: portada(), fieldId, value }),
      ).rejects.toBeInstanceOf(NotFound);
    }
  }
  await expect(
    setField(db, {
      actor: owner(),
      taskId: world.work.tasks.factura.id,
      fieldId: theirs.fieldId,
      value: "x",
    }),
  ).rejects.toBeInstanceOf(NotFound);
  expect(await valueOf(here.fieldId)).toBeNull();
  expect(await eventState(db)).toEqual(before);
});

test("la base tampoco admite un valor de otro tipo ni de otro workspace", async () => {
  const { portada: task } = world.work.tasks;
  const number = await addField(db, { projectId: world.resources.project, type: "number" });
  const theirs = await addField(db, { projectId: SPARE_RESOURCES.otrProject, type: "number" });
  const row = { taskId: task.id, workspaceId: world.workspaces.foc };
  const refused = async (values: typeof customFieldValues.$inferInsert) =>
    (await pgFailure(() => db.insert(customFieldValues).values(values)))?.code;
  expect(await refused({ ...row, fieldId: number.fieldId, type: "number", value: "3" })).toBe(
    SQLSTATE.checkViolation,
  );
  expect(await refused({ ...row, fieldId: number.fieldId, type: "text", value: "3" })).toBe(
    SQLSTATE.foreignKeyViolation,
  );
  expect(await refused({ ...row, fieldId: theirs.fieldId, type: "number", value: 3 })).toBe(
    SQLSTATE.foreignKeyViolation,
  );
});

test("quien puede editar la tarea, también con un token con write; quien solo la ve, 403", async () => {
  const { fieldId } = await addField(db, { projectId: world.resources.project });
  const set = (actor: ReturnType<typeof session> | ReturnType<typeof token>, value: string) =>
    setField(db, { actor, taskId: portada(), fieldId, value });
  await set(session(world.people.guestEdit), "De un guest");
  await db.insert(taskAssignees).values({ taskId: portada(), userId: world.people.member });
  await set(token(world.people.member), "Desde la terminal");
  await expect(set(session(world.people.guestView), "x")).rejects.toBeInstanceOf(Forbidden);
  await expect(set(session(world.people.outsider), "x")).rejects.toBeInstanceOf(NotFound);
  expect(await valueOf(fieldId)).toBe("Desde la terminal");
  await db.update(tasks).set({ deletedAt: "2026-12-01T00:00:00Z" }).where(eq(tasks.id, portada()));
  await expect(set(owner(), "x")).rejects.toMatchObject({ reason: "task_trashed" });
  await db.update(tasks).set({ deletedAt: null }).where(eq(tasks.id, portada()));
});

test("fields.kept-on-transfer: al cambiar de proyecto se conservan aparte, y al volver reaparecen", async () => {
  const workspaceId = world.workspaces.foc;
  const from = world.resources.project;
  const to = SPARE_RESOURCES.focProject;
  await db.update(projects).set({ name: "Origen" }).where(eq(projects.id, from));
  const home = await addBoard(db, { workspaceId, projectId: from });
  const away = await addBoard(db, { workspaceId, projectId: to });
  const task = await addTask(db, {
    workspaceId,
    boardId: home.boardId,
    columnId: home.columns.active,
  });
  const taskId = task.id;
  const kept = await addField(db, { projectId: from, name: "Cliente secreto" });
  const there = await addField(db, { projectId: to, name: "Destino" });
  const actor = owner();
  await setField(db, { actor, taskId, fieldId: kept.fieldId, value: "Librería Sol" });

  await transferTask(db, { actor, taskId, boardId: away.boardId });
  const moved = await getTask(db, { actor, taskId });
  const [origin] = await db
    .select({ slug: projects.slug })
    .from(projects)
    .where(eq(projects.name, "Origen"));
  const ids = moved.fields.map((field) => field.fieldId);
  expect(ids).toContain(there.fieldId);
  expect(ids).not.toContain(kept.fieldId);
  expect(moved.previousFields).toEqual([
    {
      fieldId: kept.fieldId,
      name: "Cliente secreto",
      type: "text",
      options: [],
      value: "Librería Sol",
      projectName: "Origen",
      projectSlug: origin!.slug,
    },
  ]);
  // Allí ya no se cambia.
  for (const value of ["Otra", null]) {
    await expect(
      setField(db, { actor, taskId, fieldId: kept.fieldId, value }),
    ).rejects.toBeInstanceOf(NotFound);
  }

  // Quien solo tiene la tarea no ve qué campos tenía el proyecto de origen, ni en su bitácora.
  await db.insert(grants).values({
    userId: world.people.guestComment,
    workspaceId,
    resourceType: "task",
    resourceId: taskId,
    level: "edit",
  });
  const guest = session(world.people.guestComment);
  const seen = await getTask(db, { actor: guest, taskId });
  expect(seen.previousFields).toEqual([]);
  expect(seen.fields.map((field) => field.fieldId)).toContain(there.fieldId);
  const activity = await taskActivity(db, { actor: guest, taskId });
  expect(activity.entries.map((entry) => entry.kind)).toContain("task.field_changed");
  expect(JSON.stringify(activity)).not.toContain("Cliente secreto");
  expect(JSON.stringify(await taskActivity(db, { actor, taskId }))).toContain("Cliente secreto");

  await transferTask(db, { actor, taskId, boardId: home.boardId });
  const back = await getTask(db, { actor, taskId });
  expect(back.previousFields).toEqual([]);
  expect(back.fields.find((f) => f.fieldId === kept.fieldId)?.value).toBe("Librería Sol");
  expect(JSON.stringify(await taskActivity(db, { actor: guest, taskId }))).toContain(
    "Cliente secreto",
  );
});
