// Dependencias entre tareas: quién las pone, cómo se ven desde cada lado y que `blocks` no se cierra.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, ne } from "drizzle-orm";
import * as fc from "fast-check";
import { createTestDb, pgFailure, SQLSTATE, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { createWorld, SPARE_RESOURCES, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { addBoard, addTask } from "../../../test/work";
import type { Actor } from "../../auth/can";
import { member } from "../../db/schema/auth";
import { taskDependencies } from "../../db/schema/dependencies";
import { grants } from "../../db/schema/grants";
import { columns, tasks, taskAssignees } from "../../db/schema/work";
import { Conflict, Forbidden, Invalid, NotFound } from "../../errors";
import type { DependencyKind } from "../../schemas/dependency";
import { archiveProject } from "../projects/archive";
import { unarchiveProject } from "../projects/unarchive";
import { getTask } from "../tasks/get";
import { listTasks } from "../tasks/list";
import { moveTask } from "../tasks/move";
import { restoreTask } from "../tasks/restore";
import { transferTask } from "../tasks/transfer";
import { trashTask } from "../tasks/trash";
import { addDependency } from "./add";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.delete(taskDependencies);
});

const by = (person: keyof World["people"]) => session(world.people[person]);
const add = (taskId: string, relation: DependencyKind, otherTaskId: string, actor = by("member")) =>
  addDependency(db, { actor, taskId, relation, otherTaskId });
const seen = async (taskId: string, actor = by("member")) =>
  (await getTask(db, { actor, taskId })).dependencies.map(({ relation, title }) => [
    relation,
    title,
  ]);

test("cada relación se ve desde las dos tareas, y repetirla no hace nada", async () => {
  const { portada, texto } = world.work.tasks;
  const cases = [
    ["blocks", "blocked_by"],
    ["blocked_by", "blocks"],
    ["relates_to", "relates_to"],
    ["duplicates", "duplicated_by"],
  ] as const;
  for (const [relation, reverse] of cases) {
    await db.delete(taskDependencies);
    const input = { actor: by("member"), taskId: portada.id, otherTaskId: texto.id, relation };
    await expectEmits(db, addDependency, input, ["task.dependency_added", "task.dependency_added"]);
    expect(await seen(portada.id)).toEqual([[relation, "Texto"]]);
    expect(await seen(texto.id)).toEqual([[reverse, "Portada"]]);
    const before = await eventState(db);
    await add(portada.id, relation, texto.id);
    if (reverse !== "duplicated_by") await add(texto.id, reverse, portada.id);
    expect(await eventState(db)).toEqual(before);
    // Entre dos tareas, una sola relación.
    const other = relation === "relates_to" ? "duplicates" : "relates_to";
    await expect(add(portada.id, other, texto.id)).rejects.toThrow(
      new Conflict("dependency_exists"),
    );
  }
  await expect(add(portada.id, "blocks", portada.id)).rejects.toThrow(Invalid);
  await expect(add(portada.id, "bloquea" as DependencyKind, texto.id)).rejects.toThrow(Invalid);
});

test("deps.cross-workspace: una tarea de otro workspace no existe, ni para quien está en los dos", async () => {
  const { portada, texto, factura, nomina } = world.work.tasks;
  // Está en los dos workspaces: lee las dos tareas.
  const both = by("member");
  await db.execute(
    `INSERT INTO member (id, organization_id, user_id, role, created_at)
     VALUES (uuidv7(), '${world.workspaces.otr}', '${world.people.member}', 'member', now())
     ON CONFLICT DO NOTHING`,
  );
  expect((await getTask(db, { actor: both, taskId: factura.id })).title).toBe("Factura");
  for (const [one, two] of [
    [portada.id, factura.id],
    [factura.id, portada.id],
    [portada.id, crypto.randomUUID()],
    [portada.id, "OTR-1"],
    [portada.id, "no-es-nada"],
  ] as const) {
    await expect(add(one, "blocks", two, both)).rejects.toThrow(NotFound);
  }
  // Aunque en el otro solo pueda leer: no es que le falte permiso, es que no existe.
  const there = and(
    eq(member.organizationId, world.workspaces.otr),
    eq(member.userId, world.people.member),
  );
  await db.update(member).set({ role: "guest" }).where(there);
  await db.insert(grants).values({
    workspaceId: world.workspaces.otr,
    userId: world.people.member,
    resourceType: "task",
    resourceId: factura.id,
    level: "view",
  });
  expect((await getTask(db, { actor: both, taskId: factura.id })).allowed.write).toBe(false);
  await expect(add(texto.id, "blocks", factura.id, both)).rejects.toThrow(NotFound);
  // Y la base tampoco lo admite.
  for (const workspaceId of [world.workspaces.foc, world.workspaces.otr]) {
    const failure = await pgFailure(() =>
      db
        .insert(taskDependencies)
        .values({ fromTaskId: portada.id, toTaskId: factura.id, workspaceId, type: "blocks" }),
    );
    expect(failure?.code).toBe(SQLSTATE.foreignKeyViolation);
  }
  // De otro proyecto del mismo workspace, sí.
  await add(portada.id, "blocks", nomina.id);
  expect(await seen(nomina.id)).toEqual([["blocked_by", "Portada"]]);
});

test("deps.hidden-other-task: hay que poder escribir en las dos; lo que no se ve no existe ni se nombra", async () => {
  const { portada, texto, nomina } = world.work.tasks;
  await expect(add(portada.id, "blocks", texto.id, by("guestView"))).rejects.toThrow(Forbidden);
  await expect(add(portada.id, "blocks", nomina.id, by("guestEdit"))).rejects.toThrow(NotFound);
  await expect(add(nomina.id, "blocks", portada.id, by("guestEdit"))).rejects.toThrow(NotFound);
  // Un token que solo escribe averiguaría lo que hay por lo que se le contesta: para él no existe.
  const blind = { ...token(world.people.member), scopes: ["write"] } as Actor;
  await expect(add(portada.id, "blocks", texto.id, blind)).rejects.toThrow(NotFound);
  await add(portada.id, "blocked_by", nomina.id);
  await add(portada.id, "blocks", texto.id);
  expect(await seen(portada.id)).toEqual([
    ["blocked_by", "Nómina"],
    ["blocks", "Texto"],
  ]);
  expect(await seen(portada.id, by("guestEdit"))).toEqual([["blocks", "Texto"]]);
});

test("un listado dice quién bloquea cada tarea, si se puede leer y sigue abierta", async () => {
  const { portada, texto, nomina } = world.work.tasks;
  const { tablero } = world.work.boards;
  const keys = await db.select({ id: tasks.id, number: tasks.number }).from(tasks);
  const keyOf = (id: string) => `FOC-${keys.find((task) => task.id === id)!.number}`;
  const blockers = async (actor = by("member")) =>
    (await listTasks(db, { actor, boardId: tablero.boardId })).tasks.find(
      (task) => task.id === portada.id,
    )!.blockedBy;
  await add(portada.id, "blocked_by", texto.id);
  await add(portada.id, "blocked_by", nomina.id);
  expect(await blockers()).toEqual([keyOf(texto.id), keyOf(nomina.id)]);
  expect(await blockers(by("guestView"))).toEqual([keyOf(texto.id)]);
  const place = (taskId: string, columnId: string) =>
    db.update(tasks).set({ columnId }).where(eq(tasks.id, taskId));
  await place(texto.id, tablero.columns.done);
  expect(await blockers()).toEqual([keyOf(nomina.id)]);
  await place(texto.id, tablero.columns.active);
  const [was] = await db.select().from(tasks).where(eq(tasks.id, portada.id));
  // Hecha, ya no está bloqueada.
  await place(portada.id, tablero.columns.done);
  expect(await blockers()).toEqual([]);
  await place(portada.id, was!.columnId!);
  await trashTask(db, { actor: by("owner"), taskId: texto.id });
  expect(await blockers()).toEqual([keyOf(nomina.id)]);
  await restoreTask(db, { actor: by("owner"), taskId: texto.id });
});

test("pasar a hechas una tarea bloqueada se rechaza solo si se pide", async () => {
  const { portada, texto, nomina, boceto } = world.work.tasks;
  const { tablero } = world.work.boards;
  const move = (columnId: string, actor = by("member"), ifBlocked?: "reject") =>
    moveTask(db, { actor, taskId: portada.id, columnId, ...(ifBlocked ? { ifBlocked } : {}) });
  const { done, active } = tablero.columns;
  await add(portada.id, "blocked_by", nomina.id);
  const before = await eventState(db);
  const attempt = move(done, by("member"), "reject");
  await expect(attempt).rejects.toBeInstanceOf(Conflict);
  await expect(attempt).rejects.toMatchObject({ reason: "task_blocked" });
  expect(await eventState(db)).toEqual(before);
  // Un token que no lee no puede preguntarlo; moverla sin más, sí.
  await db.insert(taskAssignees).values({ taskId: portada.id, userId: world.people.member });
  const writer = { ...token(world.people.member), scopes: ["write"] } as Actor;
  await expect(move(done, writer, "reject")).rejects.toBeInstanceOf(NotFound);
  await move(done, writer);
  await move(active, by("member"), "reject");
  // Quien no ve la que la bloquea no se entera: se mueve.
  await move(done, by("guestEdit"), "reject");
  await move(active);
  await move(done);
  await move(active);
  // Al transferirla cuentan las subtareas que acaban en una columna de hechas.
  await db.delete(taskDependencies);
  const other = await addBoard(db, {
    workspaceId: world.workspaces.foc,
    projectId: world.resources.project,
    name: "Solo hechas",
  });
  const only = other.columns.done;
  await add(boceto.id, "blocked_by", texto.id);
  const transfer = (ifBlocked?: "reject") =>
    transferTask(db, {
      actor: by("member"),
      taskId: portada.id,
      boardId: other.boardId,
      columnId: only,
      ...(ifBlocked ? { ifBlocked } : {}),
    });
  await db.delete(columns).where(and(eq(columns.boardId, other.boardId), ne(columns.id, only)));
  await expect(transfer("reject")).rejects.toMatchObject({ reason: "task_blocked" });
  await transfer();
  await transferTask(db, {
    actor: by("member"),
    taskId: portada.id,
    boardId: tablero.boardId,
    columnId: active,
  });
});

test("en la papelera o en un proyecto archivado no se cambia, y lo de la papelera no se ve ni bloquea", async () => {
  const { portada, texto, nomina } = world.work.tasks;
  const owner = by("owner");
  await add(texto.id, "blocks", portada.id);
  await trashTask(db, { actor: owner, taskId: texto.id });
  expect(await seen(portada.id)).toEqual([]);
  await expect(add(portada.id, "relates_to", texto.id)).rejects.toThrow(
    new Conflict("task_trashed"),
  );
  await restoreTask(db, { actor: owner, taskId: texto.id });
  expect(await seen(portada.id)).toEqual([["blocked_by", "Texto"]]);
  const projectId = SPARE_RESOURCES.focProject;
  await archiveProject(db, { actor: owner, projectId });
  await expect(add(portada.id, "blocks", nomina.id)).rejects.toThrow(
    new Conflict("project_archived"),
  );
  await unarchiveProject(db, { actor: owner, projectId });
});

describe("deps.cycle-detection-property", () => {
  test("blocks nunca cierra un ciclo, en cualquier orden y por los dos lados", async () => {
    const { boardId, columns } = world.work.boards.tablero;
    const nodes: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      const { id } = await addTask(db, {
        workspaceId: world.workspaces.foc,
        boardId,
        columnId: columns.active,
        title: `Nodo ${n}`,
      });
      nodes.push(id);
    }
    const node = fc.nat(nodes.length - 1);
    const step = fc.record({ from: node, to: node, reverse: fc.boolean() });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 24 }), async (steps) => {
        await db.delete(taskDependencies);
        const edges = new Map(nodes.map((_, n) => [n, new Set<number>()]));
        const reaches = (from: number, to: number): boolean =>
          from === to || [...edges.get(from)!].some((next) => reaches(next, to));
        for (const { from, to, reverse } of steps) {
          if (from === to || edges.get(from)!.has(to)) continue;
          const attempt = reverse
            ? add(nodes[to]!, "blocked_by", nodes[from]!)
            : add(nodes[from]!, "blocks", nodes[to]!);
          const reason = await attempt.then(
            () => null,
            (error: Conflict) => error.reason,
          );
          if (edges.get(to)!.has(from)) expect(reason).toBe("dependency_exists");
          else if (reaches(to, from)) expect(reason).toBe("dependency_cycle");
          else {
            expect(reason).toBeNull();
            edges.get(from)!.add(to);
          }
        }
        const stored = await db.select().from(taskDependencies);
        expect(stored).toHaveLength([...edges.values()].reduce((sum, set) => sum + set.size, 0));
      }),
      { numRuns: 25 },
    );
  }, 60_000);

  test("un ciclo que pasa por la papelera también cuenta, y los otros tipos no", async () => {
    const { portada, texto, anuncio } = world.work.tasks;
    const owner = by("owner");
    await add(portada.id, "blocks", texto.id);
    await add(texto.id, "blocks", anuncio.id);
    await trashTask(db, { actor: owner, taskId: texto.id });
    await expect(add(anuncio.id, "blocks", portada.id)).rejects.toThrow(
      new Conflict("dependency_cycle"),
    );
    await restoreTask(db, { actor: owner, taskId: texto.id });
    await add(anuncio.id, "relates_to", portada.id);
  });
});
