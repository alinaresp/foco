import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addAutomation } from "../../../test/automations";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState } from "../../../test/events";
import { addField } from "../../../test/fields";
import { createWorld, type World } from "../../../test/fixtures/world";
import { addBoard } from "../../../test/work";
import { session, token } from "../../../test/invitations";
import type { Actor } from "../../auth/can";
import { projects, tags } from "../../db/schema/work";
import { Conflict, Forbidden, Invalid, NotFound } from "../../errors";
import { automationAction, AUTOMATIONS_PER_PROJECT } from "../../schemas/automation";
import { createAutomation } from "./create";
import { listAutomations } from "./list";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const comment = { type: "comment", template: "Hola" };
const rule = (over: object = {}) => ({
  trigger: { type: "task_created" },
  conditions: [],
  actions: [comment],
  ...over,
});
const create = (input: object, actor: Actor = session(world.people.admin), projectId?: string) =>
  createAutomation(db, {
    actor,
    projectId: projectId ?? world.resources.project,
    name: "Regla",
    rule: rule(input),
  });

test("guarda la regla del ejemplo y sale en la lista con quien la creó", async () => {
  const { tablero } = world.work.boards;
  const { fieldId, optionIds } = await addField(db, {
    projectId: world.resources.project,
    type: "select",
    options: ["Alta"],
  });
  const [tag] = await db
    .insert(tags)
    .values({ workspaceId: world.workspaces.foc, name: "revisar" })
    .returning({ id: tags.id });
  const full = {
    trigger: { type: "column_changed", to: { columnId: tablero.columns.active } },
    conditions: [
      { type: "priority", priority: "high" },
      { type: "board", boardId: tablero.boardId },
      { type: "tag", tagId: tag!.id },
      { type: "field", fieldId, value: optionIds[0] },
    ],
    actions: [
      { type: "assign", userIds: [world.people.member] },
      { type: "comment", template: "Lista para {{columna}}" },
      { type: "notify", userIds: [world.people.guestView], assignees: true },
      { type: "move", to: { category: "done" } },
    ],
  };
  const { automationId } = await create(full);
  const { automations } = await listAutomations(db, {
    actor: session(world.people.owner),
    workspaceId: world.workspaces.foc,
  });
  expect(automations.find((one) => one.automationId === automationId)).toEqual({
    automationId,
    projectId: world.resources.project,
    projectName: "Producto",
    name: "Regla",
    rule: full,
    enabled: true,
    paused: false,
    creatorName: "admin",
  } as never);
});

test("automations.action-outside-project: lo de otro proyecto o workspace no existe al guardar", async () => {
  const { interno, ajeno } = world.work.boards;
  const other = await addField(db, { projectId: world.spare.focProject });
  const [foreignTag] = await db
    .insert(tags)
    .values({ workspaceId: world.workspaces.otr, name: "ajeno" })
    .returning({ id: tags.id });
  const before = await eventState(db);
  const outside: object[] = [];
  for (const board of [interno, ajeno]) {
    const place = { columnId: board.columns.done };
    outside.push(
      { actions: [{ type: "move", to: place }] },
      { actions: [comment, { type: "move", to: place }] },
      { trigger: { type: "column_changed", to: place } },
      { conditions: [{ type: "column", in: place }] },
      { conditions: [{ type: "board", boardId: board.boardId }] },
    );
  }
  outside.push(
    { trigger: { type: "field_changed", fieldId: other.fieldId } },
    { conditions: [{ type: "field", fieldId: other.fieldId, value: "x" }] },
    { conditions: [{ type: "tag", tagId: foreignTag!.id }] },
    { actions: [{ type: "add_tag", tagId: foreignTag!.id }] },
    { actions: [{ type: "assign", userIds: [world.people.outsider] }] },
    // Miembro del workspace, pero solo lee una tarea.
    { actions: [{ type: "assign", userIds: [world.people.guestComment] }] },
    { actions: [{ type: "notify", userIds: [world.people.outsider], assignees: true }] },
    { actions: [{ type: "add_tag", tagId: crypto.randomUUID() }] },
  );
  for (const input of outside) await expect(create(input)).rejects.toBeInstanceOf(NotFound);
  expect(await eventState(db)).toEqual(before);
});

test("automations.cannot-purge: fuera del vocabulario no se guarda nada", async () => {
  expect(automationAction.options.map((option) => option.shape.type.value).toSorted()).toEqual([
    "add_tag",
    "assign",
    "comment",
    "move",
    "notify",
  ]);
  const taskId = world.work.tasks.portada.id;
  const rejected: object[] = [
    ...["purge", "task.purge", "delete", "trash", "transfer", "webhook", "__proto__"].map(
      (type) => ({ actions: [{ type, taskId }] }),
    ),
    // Una acción no elige su tarea ni con quién actúa.
    { actions: [{ ...comment, taskId }] },
    { actions: [{ ...comment, actor: { via: "system" } }] },
    { actions: [] },
    { actions: Array(11).fill(comment) },
    { actions: [{ type: "comment", template: "  " }] },
    { actions: [{ type: "notify", userIds: [], assignees: false }] },
    { actions: [{ type: "assign", userIds: [] }] },
    { actions: [{ type: "move", to: { category: "purged" } }] },
    { trigger: { type: "cron", expression: "* * * * *" } },
    { trigger: null },
    { conditions: [{ type: "sql", where: "true" }] },
    { createdBy: world.people.owner },
  ];
  for (const input of rejected) await expect(create(input)).rejects.toBeInstanceOf(Invalid);
});

test("el valor de una condición es de la clase de su campo", async () => {
  const projectId = world.resources.project;
  const number = await addField(db, { projectId, type: "number" });
  const select = await addField(db, { projectId, type: "select", options: ["Uno"] });
  const condition = (fieldId: string, value: unknown) =>
    create({ conditions: [{ type: "field", fieldId, value }] });
  await expect(condition(number.fieldId, "3")).rejects.toBeInstanceOf(Invalid);
  await expect(condition(select.fieldId, "Uno")).rejects.toBeInstanceOf(Invalid);
  await condition(number.fieldId, 3);
});

test("solo owner y admin con sesión; sin acceso, 404; archivado o con demasiadas, conflicto", async () => {
  const { people, workspaces, spare } = world;
  const automation: Actor = {
    via: "automation",
    userId: people.owner,
    workspaceId: workspaces.foc,
    automationId: crypto.randomUUID(),
  };
  for (const actor of [
    session(people.member),
    session(people.guestEdit),
    token(people.owner),
    automation,
    { via: "system" } as const,
  ]) {
    await expect(create({}, actor)).rejects.toBeInstanceOf(Forbidden);
  }
  await expect(create({}, session(people.outsider))).rejects.toBeInstanceOf(NotFound);
  await expect(create({}, session(people.guestComment))).rejects.toBeInstanceOf(NotFound);

  const createdBy = people.owner;
  for (let n = 0; n < AUTOMATIONS_PER_PROJECT; n += 1) {
    await addAutomation(db, { projectId: spare.focProject, createdBy, rule: rule() });
  }
  const full = create({}, undefined, spare.focProject);
  await expect(full).rejects.toEqual(new Conflict("automations_limit"));
  await db
    .update(projects)
    .set({ archivedAt: "2026-01-01T00:00:00Z" })
    .where(eq(projects.id, spare.focProject));
  const archived = create({}, undefined, spare.focProject);
  await expect(archived).rejects.toEqual(new Conflict("project_archived"));
});

test("no se guarda una que mueve a otro tablero que el de sus condiciones: nunca podría", async () => {
  const { boardId, columns } = world.work.boards.tablero;
  const other = await addBoard(db, {
    workspaceId: world.workspaces.foc,
    projectId: world.resources.project,
  });
  const move = (columnId: string) => ({ type: "move", to: { columnId } });
  const onBoard = { type: "board", boardId };
  const inColumn = { type: "column", in: { columnId: columns.active } };
  for (const condition of [onBoard, inColumn]) {
    await expect(
      create({ conditions: [condition], actions: [move(other.columns.done)] }),
    ).rejects.toMatchObject({ reason: "automation_invalid" });
    await create({ conditions: [condition], actions: [move(columns.done)] });
  }
  // Uno que no se ve no existe, mueva a donde mueva.
  await expect(
    create({
      conditions: [{ type: "board", boardId: world.work.boards.ajeno.boardId }],
      actions: [move(columns.done)],
    }),
  ).rejects.toBeInstanceOf(NotFound);
  // Sin decir el tablero, puede ser cualquiera del proyecto.
  await create({ actions: [move(other.columns.done)] });
});
