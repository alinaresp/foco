import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, asc, eq, gt } from "drizzle-orm";
import * as fc from "fast-check";
import { addAutomation, automationState, lastEvent } from "../../../test/automations";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState } from "../../../test/events";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { type Action, can } from "../../auth/can";
import { member, user } from "../../db/schema/auth";
import { automationRuns, automations } from "../../db/schema/automations";
import { comments, mentions } from "../../db/schema/comments";
import { events } from "../../db/schema/events";
import { projects, tags, taskAssignees, tasks, taskTags } from "../../db/schema/work";
import { type AutomationAction, CHAIN_RUNS_MAX } from "../../schemas/automation";
import { listComments } from "../comments/list";
import { addDependency } from "../dependencies/add";
import { moveTask } from "../tasks/move";
import { transferTask } from "../tasks/transfer";
import { trashTask } from "../tasks/trash";
import { updateTask } from "../tasks/update";
import { deleteAutomation } from "./delete";
import { dueAutomations } from "./due";
import { runAutomation } from "./run";

let db: TestDb;
let world: World;
beforeEach(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterEach(() => db.close());

const add = (
  actions: unknown[],
  over: { createdBy?: string | null; conditions?: unknown[] } = {},
) =>
  addAutomation(db, {
    projectId: world.resources.project,
    createdBy: over.createdBy === undefined ? world.people.admin : over.createdBy,
    rule: {
      trigger: { type: "column_changed", to: null },
      conditions: over.conditions ?? [],
      actions,
    },
  });
/** Alguien mueve «Portada» a «En curso». */
async function move(): Promise<string> {
  await moveTask(db, {
    actor: session(world.people.owner),
    taskId: world.work.tasks.portada.id,
    columnId: world.work.boards.tablero.columns.active,
  });
  return lastEvent(db, "task.moved");
}
const since = (seq: number) =>
  db.select().from(events).where(gt(events.seq, seq)).orderBy(asc(events.seq));
const comment = (template: string) => ({ type: "comment", template });

test("hace todas las acciones, en orden y a nombre de la regla", async () => {
  const { portada } = world.work.tasks;
  const [tag] = await db
    .insert(tags)
    .values({ workspaceId: world.workspaces.foc, name: "listo" })
    .returning({ id: tags.id });
  const automationId = await add([
    { type: "assign", userIds: [world.people.member] },
    { type: "add_tag", tagId: tag!.id },
    { type: "move", to: { category: "done" } },
    comment("Lista en {{columna}}: {{tarea}}"),
    { type: "notify", userIds: [world.people.guestView], assignees: true },
  ]);
  const eventId = await move();
  const { lastSeq } = await eventState(db);
  expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "done" });

  const emitted = await since(lastSeq);
  expect(emitted.map(({ type, actorId, actorClient }) => [type, actorId, actorClient])).toEqual([
    ...[
      "task.assignees_changed",
      "task.tag_added",
      "task.moved",
      "comment.created",
      "automation.notified",
    ].map((type) => [type, world.people.admin, "automation"]),
    ["automation.ran", null, "system"],
  ] as never);
  expect((emitted[4]!.payload as { userIds: string[] }).userIds.toSorted()).toEqual(
    [world.people.guestView, world.people.member].toSorted(),
  );
  // Nadie firma el comentario (DP-26) y nadie lo puede editar como suyo.
  const { threads } = await listComments(db, {
    actor: session(world.people.admin),
    taskId: portada.id,
  });
  expect(threads).toMatchObject([
    { automated: true, author: null, bodyMd: "Lista en Hecho: Portada", allowed: { edit: false } },
  ]);
});

test("si una acción falla no se hace ninguna, y queda dicho por qué", async () => {
  const automationId = await add([
    { type: "assign", userIds: [world.people.member] },
    comment("Hola"),
    { type: "move", to: { columnId: world.work.boards.campana.columns.done } },
  ]);
  const eventId = await move();
  const { lastSeq } = await eventState(db);
  expect(await runAutomation(db, { automationId, eventId })).toEqual({
    outcome: "failed",
    reason: "column_not_found",
  });
  expect((await since(lastSeq)).map(({ type }) => type)).toEqual(["automation.ran"]);
  expect(await db.select().from(taskAssignees)).toEqual([]);
  expect(await db.select().from(comments)).toEqual([]);
  expect(await automationState(db, automationId)).toEqual({ enabled: true, paused: false });
});

test("no da por hecha una tarea bloqueada", async () => {
  const actor = session(world.people.owner);
  const { portada, texto } = world.work.tasks;
  await addDependency(db, {
    actor,
    taskId: portada.id,
    relation: "blocked_by",
    otherTaskId: texto.id,
  });
  const automationId = await add([{ type: "move", to: { category: "done" } }]);
  expect(await runAutomation(db, { automationId, eventId: await move() })).toEqual({
    outcome: "failed",
    reason: "task_blocked",
  });
});

test("no toca: parada, sin cumplirse, de otro proyecto, en la papelera, archivada o transferida", async () => {
  const actor = session(world.people.owner);
  const { portada } = world.work.tasks;
  const automationId = await add([comment("Hola")]);
  const unmet = await add([comment("Hola")], {
    conditions: [{ type: "priority", priority: "urgent" }],
  });
  const elsewhere = await addAutomation(db, {
    projectId: world.spare.focProject,
    createdBy: world.people.owner,
    rule: {
      trigger: { type: "column_changed", to: null },
      conditions: [],
      actions: [comment("Hola")],
    },
  });
  const eventId = await move();
  const skips = async (id: string, by = eventId) => {
    const before = await eventState(db);
    expect(await runAutomation(db, { automationId: id, eventId: by })).toEqual({
      outcome: "skipped",
    });
    expect(await eventState(db)).toEqual(before);
  };
  await skips(unmet);
  await skips(elsewhere);
  await skips(crypto.randomUUID());
  await skips(automationId, crypto.randomUUID());
  await db.update(automations).set({ enabled: false }).where(eq(automations.id, automationId));
  await skips(automationId);
  await db.update(automations).set({ enabled: true }).where(eq(automations.id, automationId));

  const project = eq(projects.id, world.resources.project);
  await db.update(projects).set({ archivedAt: "2026-01-01T00:00:00Z" }).where(project);
  await skips(automationId);
  await db.update(projects).set({ archivedAt: null }).where(project);

  const { interno } = world.work.boards;
  await transferTask(db, {
    actor,
    taskId: portada.id,
    boardId: interno.boardId,
    columnId: interno.columns.active,
  });
  await skips(automationId);
  await skips(elsewhere);
  await trashTask(db, { actor, taskId: portada.id });
  await skips(elsewhere, await lastEvent(db, "task.transferred"));
});

test("automations.action-outside-project: tampoco al ejecutar, aunque se guardara", async () => {
  const { interno, ajeno } = world.work.boards;
  const [foreignTag] = await db
    .insert(tags)
    .values({ workspaceId: world.workspaces.otr, name: "ajeno" })
    .returning({ id: tags.id });
  const eventId = await move();
  const outside: [object, string][] = [
    [{ type: "move", to: { columnId: interno.columns.done } }, "column_not_found"],
    [{ type: "move", to: { columnId: ajeno.columns.done } }, "column_not_found"],
    [{ type: "add_tag", tagId: foreignTag!.id }, "tag_not_found"],
    [{ type: "assign", userIds: [world.people.outsider] }, "user_not_found"],
  ];
  for (const [action, reason] of outside) {
    const automationId = await add([action]);
    const outcome = await runAutomation(db, { automationId, eventId });
    expect(outcome).toEqual({ outcome: "failed", reason });
  }
  // Con otra tarea u otro proyecto escritos dentro, la regla entera deja de valer.
  const other = await add([{ ...comment("Hola"), taskId: world.work.tasks.nomina.id }]);
  expect(await runAutomation(db, { automationId: other, eventId })).toEqual({
    outcome: "failed",
    reason: "automation_invalid",
  });
  // A quien no lee la tarea no se le avisa.
  const notify = await add([
    { type: "notify", userIds: [world.people.outsider], assignees: false },
  ]);
  const { lastSeq } = await eventState(db);
  await runAutomation(db, { automationId: notify, eventId });
  expect((await since(lastSeq)).map(({ type }) => type)).toEqual(["automation.ran"]);
});

test("automations.cannot-purge: una purga escrita en la base no se ejecuta", async () => {
  const eventId = await move();
  const { portada } = world.work.tasks;
  for (const type of ["purge", "task.purge", "trash", "delete"]) {
    const automationId = await add([{ type, taskId: portada.id }], {
      createdBy: world.people.owner,
    });
    expect(await runAutomation(db, { automationId, eventId })).toEqual({
      outcome: "failed",
      reason: "automation_invalid",
    });
  }
  const [task] = await db.select().from(tasks).where(eq(tasks.id, portada.id));
  expect(task!.deletedAt).toBeNull();
});

test("automations.template-injection: un título no menciona a nadie; el texto de la regla, sí", async () => {
  const { portada } = world.work.tasks;
  const title = "{{clave}} @owner <b>[x](https://a.test)";
  await updateTask(db, {
    actor: session(world.people.owner),
    taskId: portada.id,
    changes: { title },
  });
  const automationId = await add([comment("{{tarea}} para @member")]);
  await runAutomation(db, { automationId, eventId: await move() });
  const [written] = await db.select().from(comments);
  expect(written!.bodyMd).toBe(
    "\\{\\{clave\\}\\} \\@owner \\<b\\>\\[x\\]\\(https\\://a\\.test\\) para @member",
  );
  expect((await db.select().from(mentions)).map(({ handle }) => handle)).toEqual(["member"]);
});

describe("can.automation-uses-creator-permissions", () => {
  const role = (userId: string, to: string) =>
    db
      .update(member)
      .set({ role: to })
      .where(and(eq(member.organizationId, world.workspaces.foc), eq(member.userId, userId)));

  test("si quien la creó pierde el acceso, la acción falla y la regla se pausa", async () => {
    const { admin } = world.people;
    const automationId = await add([comment("Hola"), { type: "move", to: { category: "done" } }]);
    const eventId = await move();
    await role(admin, "guest");
    const { lastSeq } = await eventState(db);
    expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "paused" });
    expect(await db.select().from(comments)).toEqual([]);
    expect(await automationState(db, automationId)).toEqual({ enabled: false, paused: true });
    expect((await since(lastSeq)).map(({ type }) => type)).toEqual([
      "automation.ran",
      "automation.paused",
    ]);
    // Ya no se ejecuta, aunque recupere el acceso, hasta que alguien la active.
    await role(admin, "admin");
    expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "skipped" });
  });

  test("solo pierde parte: comenta quien puede comentar, y no mueve", async () => {
    const { guestComment } = world.people;
    const eventId = await move();
    const talks = await add([comment("Hola")], { createdBy: guestComment });
    expect(await runAutomation(db, { automationId: talks, eventId })).toEqual({ outcome: "done" });
    const moves = await add([comment("Hola"), { type: "move", to: { category: "done" } }], {
      createdBy: guestComment,
    });
    expect(await runAutomation(db, { automationId: moves, eventId })).toEqual({
      outcome: "paused",
    });
    expect(await db.select().from(comments)).toHaveLength(1);
  });

  test("de admin a member sigue: aún puede hacerlo", async () => {
    const automationId = await add([{ type: "move", to: { category: "done" } }]);
    await role(world.people.admin, "member");
    expect(await runAutomation(db, { automationId, eventId: await move() })).toEqual({
      outcome: "done",
    });
  });

  test("sin la cuenta de quien la creó, se pausa", async () => {
    const { admin } = world.people;
    const automationId = await add([comment("Hola")]);
    const eventId = await move();
    await db.delete(user).where(eq(user.id, admin));
    expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "paused" });
  });
});

test("un job repetido no la ejecuta dos veces", async () => {
  const automationId = await add([comment("Hola")]);
  const eventId = await move();
  expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "done" });
  expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "skipped" });
  expect(await db.select().from(comments)).toHaveLength(1);
});

test("llegar a una categoría cuenta aunque después cambie de tablero", async () => {
  const actor = session(world.people.owner);
  const { tablero, campana } = world.work.boards;
  const automationId = await addAutomation(db, {
    projectId: world.resources.project,
    createdBy: world.people.owner,
    rule: {
      trigger: { type: "column_changed", to: { category: "active" } },
      conditions: [],
      actions: [comment("Hola")],
    },
  });
  const eventId = await move();
  await transferTask(db, {
    actor,
    taskId: world.work.tasks.portada.id,
    boardId: campana.boardId,
    columnId: campana.columns.done,
  });
  expect(tablero.boardId).not.toBe(campana.boardId);
  expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "done" });
});

describe("automations.loop-bomb", () => {
  /** Como el worker, hasta que no quede ninguno: cada evento, con todas sus reglas. */
  async function settle(from: number): Promise<void> {
    let seq = from;
    for (;;) {
      const [next] = await db
        .select({ id: events.id, seq: events.seq })
        .from(events)
        .where(gt(events.seq, seq))
        .orderBy(asc(events.seq))
        .limit(1);
      if (next === undefined) return;
      for (const automationId of await dueAutomations(db, { eventId: next.id })) {
        await runAutomation(db, { automationId, eventId: next.id });
      }
      seq = next.seq;
    }
  }
  const whenIn = (from: string, to: string) =>
    addAutomation(db, {
      projectId: world.resources.project,
      createdBy: world.people.owner,
      rule: {
        trigger: { type: "column_changed", to: { columnId: from } },
        conditions: [],
        actions: [{ type: "move", to: { columnId: to } }],
      },
    });
  const outcomes = async () =>
    (await db.select().from(automationRuns).orderBy(asc(automationRuns.id))).map(
      ({ outcome, reason }) => [outcome, reason],
    );

  test("dos reglas que se disparan mutuamente: cinco y corte, registrado", async () => {
    const { active, done } = world.work.boards.tablero.columns;
    await whenIn(active, done);
    await whenIn(done, active);
    const { lastSeq } = await eventState(db);
    await move();
    await settle(lastSeq);
    expect(await outcomes()).toEqual([...Array(5).fill(["done", null]), ["cut", "chain_too_long"]]);
    const chained = (await since(lastSeq)).filter(({ type }) => type === "task.moved");
    expect(chained.map(({ chainDepth }) => chainDepth)).toEqual([null, 1, 2, 3, 4, 5]);
    expect(new Set(chained.slice(1).map(({ chainId }) => chainId))).toEqual(
      new Set([chained[0]!.id]),
    );
    // Otro cambio de una persona empieza de cero, y las reglas siguen activas.
    await moveTask(db, {
      actor: session(world.people.owner),
      taskId: world.work.tasks.portada.id,
      columnId: world.work.boards.tablero.columns.not_started,
    });
    const { lastSeq: again } = await eventState(db);
    await move();
    await settle(again);
    expect(await outcomes()).toHaveLength(12);
  });

  test("borrar una regla no devuelve a la cadena lo que ya gastó", async () => {
    const { active, done } = world.work.boards.tablero.columns;
    const automationId = await whenIn(active, done);
    const eventId = await move();
    await runAutomation(db, { automationId, eventId });
    await deleteAutomation(db, { actor: session(world.people.owner), automationId });
    expect(await db.select().from(automationRuns)).toMatchObject([
      { automationId: null, chainId: eventId, outcome: "done" },
    ]);
  });

  test("muchas reglas que se disparan todas entre sí: la cadena entera se para justo en su tope", async () => {
    const { active, done, not_started, closed } = world.work.boards.tablero.columns;
    // Cada movimiento dispararía otros tres: con solo la profundidad, cientos de ejecuciones.
    for (const to of [done, not_started, closed, active]) {
      await add([{ type: "move", to: { columnId: to } }]);
    }
    const { lastSeq } = await eventState(db);
    const eventId = await move();
    // Las que ya lleva, de reglas que se borraron entretanto.
    const before = CHAIN_RUNS_MAX - 3;
    await db.insert(automationRuns).values(
      Array.from({ length: before }, () => ({
        automationId: null,
        eventId,
        chainId: eventId,
        outcome: "done" as const,
      })),
    );
    await settle(lastSeq);
    const all = await outcomes();
    expect(all.filter(([outcome]) => outcome !== "cut")).toHaveLength(CHAIN_RUNS_MAX);
    expect(all.at(-1)).toEqual(["cut", "chain_too_long"]);
  });
});

test("automations.property-never-exceeds-permissions: reglas al azar", async () => {
  const { boards, tasks: made } = world.work;
  const inserted = await db
    .insert(tags)
    .values([
      { workspaceId: world.workspaces.foc, name: "propio" },
      { workspaceId: world.workspaces.otr, name: "ajeno" },
    ])
    .returning({ id: tags.id });
  const people = Object.keys(world.people) as WorldPerson[];
  const person = fc.constantFrom(...people).map((name) => world.people[name]);
  const place = fc.oneof(
    fc
      .constantFrom(...Object.values(boards).flatMap(({ columns }) => Object.values(columns)))
      .map((columnId) => ({ columnId })),
    fc
      .constantFrom("not_started" as const, "active" as const, "done" as const)
      .map((category) => ({ category })),
  );
  const action: fc.Arbitrary<AutomationAction> = fc.oneof(
    place.map((to) => ({ type: "move" as const, to })),
    fc
      .uniqueArray(person, { minLength: 1, maxLength: 2 })
      .map((userIds) => ({ type: "assign" as const, userIds })),
    fc.constantFrom(...inserted).map(({ id }) => ({ type: "add_tag" as const, tagId: id })),
    fc
      .constantFrom("Hola", "{{tarea}} @owner", "{{purge}}")
      .map((template) => ({ type: "comment" as const, template })),
    person.map((userId) => ({ type: "notify" as const, userIds: [userId], assignees: true })),
  );
  const eventId = await move();
  const portada = {
    kind: "task" as const,
    workspaceId: world.workspaces.foc,
    projectId: world.resources.project,
    taskId: made.portada.id,
    parentTaskId: null,
  };
  const needs: Record<string, Action> = {
    "comment.created": "task.comment",
    "automation.notified": "task.comment",
  };
  const outcomes = new Set<string>();
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...people),
      fc.array(action, { minLength: 1, maxLength: 3 }),
      async (creator, actions) => {
        const createdBy = world.people[creator];
        const automationId = await add(actions, { createdBy });
        const { lastSeq } = await eventState(db);
        const { outcome } = await runAutomation(db, { automationId, eventId });
        outcomes.add(`${creator}:${outcome}`);
        const did = (await since(lastSeq)).filter(
          ({ actorClient }) => actorClient === "automation",
        );
        for (const one of did) {
          // Siempre sobre su tarea, y nada que esa persona no pudiera hacer con su sesión.
          expect(one).toMatchObject({
            taskId: portada.taskId,
            projectId: portada.projectId,
            workspaceId: portada.workspaceId,
            actorId: createdBy,
          });
          const needed = needs[one.type] ?? "task.write";
          expect(await db.transaction((tx) => can(tx, session(createdBy), needed, portada))).toBe(
            true,
          );
        }
        if (outcome !== "done") expect(did).toEqual([]);
      },
    ),
    { numRuns: 150 },
  );
  // Las demás tareas, como estaban, y ningún tag ajeno.
  const placed = await db.select({ id: tasks.id, columnId: tasks.columnId }).from(tasks);
  expect(placed.find(({ id }) => id === made.nomina.id)!.columnId).toBe(
    boards.interno.columns.not_started,
  );
  expect((await db.select().from(taskTags)).map(({ tagId }) => tagId)).not.toContain(
    inserted[1]!.id,
  );
  // Se probaron de verdad los dos lados.
  expect(outcomes).toContain("owner:done");
  expect(outcomes).toContain("outsider:paused");
  expect(outcomes).not.toContain("outsider:done");
}, 60_000);
