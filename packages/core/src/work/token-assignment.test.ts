// Por el CLI y el MCP, member y guest solo cambian las tareas que tienen asignadas (PRD §5.7, DP-40):
// can.token-needs-assignment y escalation.token-self-assign en cada operación, no solo en `can()`.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../test/db";
import { createWorld, type World, type WorldPerson } from "../../test/fixtures/world";
import { session, token } from "../../test/invitations";
import { addTask } from "../../test/work";
import type { Actor } from "../auth/can";
import { events } from "../db/schema/events";
import { tags, taskAssignees, tasks, taskTags } from "../db/schema/work";
import { Conflict, Forbidden, Invalid, NotFound } from "../errors";
import { createChecklist } from "../usecases/checklists/create";
import { createComment } from "../usecases/comments/create";
import { addDependency } from "../usecases/dependencies/add";
import { addTag } from "../usecases/tasks/add-tag";
import { createTask } from "../usecases/tasks/create";
import { taskDestinations } from "../usecases/tasks/destinations";
import { getTask } from "../usecases/tasks/get";
import { moveTask } from "../usecases/tasks/move";
import { restoreTask } from "../usecases/tasks/restore";
import { setAssignees } from "../usecases/tasks/set-assignees";
import { transferTask } from "../usecases/tasks/transfer";
import { trashTask } from "../usecases/tasks/trash";
import { updateTask } from "../usecases/tasks/update";
import { listTrash } from "../usecases/trash/list";

let db: TestDb;
let world: World;
let tagId: string;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  const [tag] = await db
    .insert(tags)
    .values({ workspaceId: world.workspaces.foc, name: "Urgente" })
    .returning({ id: tags.id });
  tagId = tag!.id;
});
afterAll(() => db.close());

const boardId = () => world.work.boards.tablero.boardId;
const columns = () => world.work.boards.tablero.columns;
/** Una tarea de «Tablero», asignada a esas personas. */
async function task(people: readonly WorldPerson[] = [], parentId?: string): Promise<string> {
  const { id } = await addTask(db, {
    workspaceId: world.workspaces.foc,
    boardId: boardId(),
    columnId: columns().not_started,
    ...(parentId === undefined ? {} : { parentId }),
  });
  for (const who of people) {
    await db.insert(taskAssignees).values({ taskId: id, userId: world.people[who] });
  }
  return id;
}
const assigned = async (taskId: string) =>
  (await db.select().from(taskAssignees).where(eq(taskAssignees.taskId, taskId))).map(
    ({ userId }) => userId,
  );
const eventCount = async () => {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(events);
  return row!.n;
};
/** Rechazada por no tenerla asignada, y dicho así: quien la ve puede saberlo. */
async function refused(work: Promise<unknown>) {
  const error = await work.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(Forbidden);
  expect((error as Forbidden).reason).toBe("task_not_assigned");
}

/** Todo lo que cambia una tarea. */
const CHANGES: Record<string, (actor: Actor, taskId: string) => Promise<unknown>> = {
  editar: (actor, taskId) => updateTask(db, { actor, taskId, changes: { title: "Otra" } }),
  mover: (actor, taskId) => moveTask(db, { actor, taskId, columnId: columns().done }),
  etiquetar: (actor, taskId) => addTag(db, { actor, taskId, tagId }),
  checklist: (actor, taskId) => createChecklist(db, { actor, taskId, name: "Pasos" }),
  "crear una subtarea": (actor, parentId) =>
    createTask(db, { actor, boardId: boardId(), parentId, title: "Hija" }),
  transferir: (actor, taskId) =>
    transferTask(db, { actor, taskId, boardId: world.work.boards.campana.boardId }),
  "enviar a la papelera": (actor, taskId) => trashTask(db, { actor, taskId }),
  restaurar: (actor, taskId) => restoreTask(db, { actor, taskId }),
};

describe("can.token-needs-assignment", () => {
  for (const who of ["member", "guestEdit"] as const) {
    test(`${who}: sin tenerla asignada no cambia nada, sea de otro o de nadie; asignada, sí`, async () => {
      const actor = token(world.people[who]);
      for (const others of [[], ["admin"]] as const) {
        const taskId = await task(others);
        const before = await eventCount();
        for (const change of Object.values(CHANGES)) await refused(change(actor, taskId));
        await refused(taskDestinations(db, { actor, taskId }));
        expect(await eventCount()).toBe(before);
        // La web no cambia: la misma persona, con su sesión.
        await updateTask(db, {
          actor: session(world.people[who]),
          taskId,
          changes: { title: "Desde la web" },
        });
      }
      const mine = await task(["admin", who]);
      for (const change of Object.values(CHANGES)) await change(actor, mine);
    });
  }

  test("owner y admin cambian cualquiera; quien no la ve, sigue sin verla", async () => {
    for (const who of ["owner", "admin"] as const) {
      const taskId = await task();
      for (const change of Object.values(CHANGES)) {
        await change(token(world.people[who]), taskId);
      }
    }
    const taskId = await task();
    for (const change of Object.values(CHANGES)) {
      await expect(change(token(world.people.outsider), taskId)).rejects.toBeInstanceOf(NotFound);
    }
  });

  test("estar asignado no da lo que el rol no da: un guest que solo la ve no la cambia", async () => {
    const taskId = await task(["guestView"]);
    const work = updateTask(db, {
      actor: token(world.people.guestView),
      taskId,
      changes: { title: "No" },
    });
    const error = await work.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Forbidden);
    expect((error as Forbidden).reason).toBeUndefined();
  });

  test("comentar y leer siguen al rol", async () => {
    const taskId = await task();
    const actor = token(world.people.member);
    await createComment(db, { actor, taskId, bodyMd: "Visto" });
    const seen = await getTask(db, { actor, taskId });
    expect(seen).toMatchObject({
      needsAssignment: true,
      allowed: { write: false, comment: true, addSubtask: false, transfer: false },
    });
    const web = await getTask(db, { actor: session(world.people.member), taskId });
    expect(web).toMatchObject({ needsAssignment: false, allowed: { write: true } });
    const mine = await getTask(db, { actor, taskId: await task(["member"]) });
    expect(mine).toMatchObject({ needsAssignment: false, allowed: { write: true } });
  });

  test("unir dos tareas cambia las dos: hacen falta las dos", async () => {
    const actor = token(world.people.member);
    const [mine, theirs, other] = [
      await task(["member"]),
      await task(["admin"]),
      await task(["member"]),
    ];
    const join = (taskId: string, otherTaskId: string) =>
      addDependency(db, { actor, taskId, otherTaskId, relation: "blocks" });
    await refused(join(mine, theirs));
    await refused(join(theirs, mine));
    await join(mine, other);
  });

  test("lo que arrastra a sus subtareas necesita también las subtareas", async () => {
    const actor = token(world.people.member);
    const parent = await task(["member"]);
    const child = await task(["admin"], parent);
    await refused(trashTask(db, { actor, taskId: parent }));
    await refused(CHANGES["transferir"]!(actor, parent));
    // A un token que no lee no se le dice que hay una subtarea.
    const blind = { ...actor, scopes: ["write"] } as Actor;
    await expect(trashTask(db, { actor: blind, taskId: parent })).rejects.toBeInstanceOf(NotFound);
    // Se dice de antemano, y tampoco vale si la subtarea está en la papelera: cambiaría de tablero.
    const allowed = async () => (await getTask(db, { actor, taskId: parent })).allowed;
    expect(await allowed()).toMatchObject({ write: true, transfer: false });
    await refused(taskDestinations(db, { actor, taskId: parent }));
    await trashTask(db, { actor: session(world.people.member), taskId: child });
    await refused(CHANGES["transferir"]!(actor, parent));
    const boardOf = async (id: string) =>
      (await db.select().from(tasks).where(eq(tasks.id, id)))[0]!.boardId;
    expect([await boardOf(parent), await boardOf(child)]).toEqual([boardId(), boardId()]);
    await restoreTask(db, { actor: session(world.people.member), taskId: child });
    // Lo que no la toca, sí.
    await updateTask(db, { actor, taskId: parent, changes: { title: "Padre" } });

    await trashTask(db, { actor: session(world.people.member), taskId: parent });
    await refused(restoreTask(db, { actor, taskId: parent }));
    const listed = async () =>
      (await listTrash(db, { actor, workspaceId: world.workspaces.foc })).tasks.find(
        ({ taskId }) => taskId === parent,
      )?.restore;
    expect([(await allowed()).restore, await listed()]).toEqual([false, "no"]);
    await db.insert(taskAssignees).values({ taskId: child, userId: world.people.member });
    expect([(await allowed()).restore, await listed()]).toEqual([true, "yes"]);
    await restoreTask(db, { actor, taskId: parent });
    await trashTask(db, { actor, taskId: parent });
    const [row] = await db.select().from(tasks).where(eq(tasks.id, child));
    expect(row!.deletedAt).not.toBeNull();
  });

  test("la papelera dice cuáles puede restaurar", async () => {
    const [mine, theirs] = [await task(["member"]), await task(["admin"])];
    for (const taskId of [mine, theirs]) {
      await trashTask(db, { actor: session(world.people.owner), taskId });
    }
    const restore = async (actor: Actor) => {
      const { tasks: listed } = await listTrash(db, { actor, workspaceId: world.workspaces.foc });
      return [mine, theirs].map((id) => listed.find(({ taskId }) => taskId === id)?.restore);
    };
    expect(await restore(token(world.people.member))).toEqual(["yes", "no"]);
    expect(await restore(token(world.people.admin))).toEqual(["yes", "yes"]);
    expect(await restore(session(world.people.member))).toEqual(["yes", "yes"]);
  });
});

describe("escalation.token-self-assign", () => {
  test("no puede asignársela para poder cambiarla, ni quitársela a quien la tiene", async () => {
    const taskId = await task(["admin"]);
    for (const who of ["member", "guestEdit"] as const) {
      const actor = token(world.people[who]);
      const self = world.people[who];
      await refused(setAssignees(db, { actor, taskId, userIds: [self] }));
      await refused(setAssignees(db, { actor, taskId, add: [self], remove: [] }));
      await refused(setAssignees(db, { actor, taskId, add: [], remove: [world.people.admin] }));
    }
    expect(await assigned(taskId)).toEqual([world.people.admin]);
  });

  test("la suya puede pasarla a otra persona, y deja de poder cambiarla", async () => {
    const taskId = await task(["member"]);
    const actor = token(world.people.member);
    await setAssignees(db, { actor, taskId, userIds: [world.people.admin] });
    await refused(setAssignees(db, { actor, taskId, userIds: [world.people.member] }));
  });
});

describe("crear con un token", () => {
  const create = async (actor: Actor, extra: object = {}) =>
    (await createTask(db, { actor, boardId: boardId(), title: "Nueva", ...extra })).taskId;

  test("queda asignada a quien la crea; con la sesión, a nadie, como hasta ahora", async () => {
    for (const who of ["member", "guestEdit", "owner"] as const) {
      const taskId = await create(token(world.people[who]));
      expect(await assigned(taskId)).toEqual([world.people[who]]);
    }
    expect(await assigned(await create(session(world.people.member)))).toEqual([]);
  });

  test("si se dice para quién es, solo para esa persona; con sus tags en la misma operación", async () => {
    const taskId = await create(token(world.people.member), {
      assigneeIds: [world.people.admin, world.people.admin],
      tagIds: [tagId, tagId.toUpperCase()],
    });
    expect(await assigned(taskId)).toEqual([world.people.admin]);
    const put = await db.select().from(taskTags).where(eq(taskTags.taskId, taskId));
    expect(put.map((row) => row.tagId)).toEqual([tagId]);
    expect(
      (await db.select({ type: events.type }).from(events).where(eq(events.taskId, taskId)))
        .map(({ type }) => type)
        .toSorted(),
    ).toEqual(["task.assignees_changed", "task.created", "task.tag_added"]);
  });

  test("alguien que no puede verla o un tag ajeno: no se crea nada", async () => {
    const before = await eventCount();
    const actor = token(world.people.member);
    for (const extra of [
      { assigneeIds: [world.people.outsider] },
      { assigneeIds: ["nadie"] },
      { tagIds: [crypto.randomUUID()] },
      { newTags: ["Recién"], tagIds: [crypto.randomUUID()] },
      { newTags: ["Recién"], columnId: crypto.randomUUID() },
    ]) {
      await expect(create(actor, extra)).rejects.toBeInstanceOf(NotFound);
    }
    // Lo que se crea con ella se va con ella: ni el primer tag si falla el segundo.
    for (const newTags of [
      ["Recién", "RECIÉN"],
      ["Recién", "urgente"],
      ["Recién", "x".repeat(60)],
    ]) {
      const error = await create(actor, { newTags }).catch((caught: unknown) => caught);
      expect([Conflict, Invalid].some((kind) => error instanceof kind)).toBe(true);
    }
    expect(await eventCount()).toBe(before);
    expect(await db.select().from(tags).where(eq(tags.name, "Recién"))).toEqual([]);
  });

  test("poner un tag nuevo en una tarea: se crea con ella asignada o no queda suelto", async () => {
    const actor = token(world.people.member);
    const theirs = await task(["admin"]);
    const before = await eventCount();
    await refused(addTag(db, { actor, taskId: theirs, newTag: "Estreno" }));
    expect(await eventCount()).toBe(before);
    const mine = await task(["member"]);
    await addTag(db, { actor, taskId: mine, newTag: "Estreno" });
    const taken = addTag(db, { actor, taskId: mine, newTag: "ESTRENO" });
    await expect(taken).rejects.toMatchObject({ reason: "tag_exists" });
    expect(await eventCount()).toBe(before + 2);
  });

  test("crear tags sigue pidiendo lo suyo: un guest con `edit` crea la tarea, no el tag", async () => {
    const before = await eventCount();
    const guest = token(world.people.guestEdit);
    await expect(create(guest, { newTags: ["De fuera"] })).rejects.toBeInstanceOf(Forbidden);
    expect(await eventCount()).toBe(before);
    // Con solo `write` no lee los tags del workspace, pero sí pone el que crea.
    const writer = { ...token(world.people.member), scopes: ["write"] } as Actor;
    const taskId = await create(writer, { newTags: ["Recién"] });
    const [put] = await db
      .select({ name: tags.name })
      .from(taskTags)
      .innerJoin(tags, eq(tags.id, taskTags.tagId))
      .where(eq(taskTags.taskId, taskId));
    expect(put?.name).toBe("Recién");
  });
});
