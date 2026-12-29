import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import { addChecklist } from "../../../test/checklists";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, SPARE_RESOURCES, type World } from "../../../test/fixtures/world";
import { addField, addFieldValue } from "../../../test/fields";
import { session } from "../../../test/invitations";
import { addBoard, addTask } from "../../../test/work";
import { organization } from "../../db/schema/auth";
import { checklistItems, tags, taskAssignees, tasks, taskTags } from "../../db/schema/work";
import { Forbidden, Invalid, NotFound } from "../../errors";
import { LIST_LIMIT, type TaskListQuery } from "../../schemas/task-list";
import { addDependency } from "../dependencies/add";
import { listTasks } from "./list";
import { trashTask } from "./trash";

let db: TestDb;
let world: World;
let board: Awaited<ReturnType<typeof addBoard>>;
const ids: Record<string, string> = {};
const NOW = Temporal.Instant.from("2026-12-21T12:00:00Z"); // lunes, en UTC

beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  board = await addBoard(db, {
    workspaceId: world.workspaces.foc,
    projectId: world.resources.project,
  });
  const c = board.columns;
  const add = async (name: string, fields: Record<string, unknown>) => {
    const t = await addTask(db, {
      workspaceId: world.workspaces.foc,
      boardId: board.boardId,
      columnId: c.not_started,
      title: name,
      ...fields,
    });
    ids[name] = t.id;
    return t;
  };
  await add("Bravo", { priority: "high", dueDate: "2026-12-20" });
  await add("alfa", { priority: "low", dueDate: "2026-12-21" });
  await add("Charlie", { columnId: c.active, priority: "urgent", dueDate: "2026-12-24" });
  await add("Delta", { columnId: c.done });
  await add("Hija de Bravo", { parentId: ids["Bravo"], columnId: c.done });
  await add("Hija 2 de Bravo", { parentId: ids["Bravo"], columnId: c.active });
  await add("Tirada", { dueDate: "2026-12-21" });
  await trashTask(db, { actor: session(world.people.owner), taskId: ids["Tirada"]! });
  await db.insert(taskAssignees).values({ taskId: ids["alfa"]!, userId: world.people.member });
  const [tag] = await db
    .insert(tags)
    .values({ workspaceId: world.workspaces.foc, name: "Lista" })
    .returning({ id: tags.id });
  ids["tag"] = tag!.id;
  await db
    .insert(taskTags)
    .values({ taskId: ids["Charlie"]!, tagId: tag!.id, workspaceId: world.workspaces.foc });
  const { itemIds } = await addChecklist(db, ids["Charlie"]!, ["Uno", "Dos"]);
  await db.update(checklistItems).set({ done: true }).where(eq(checklistItems.id, itemIds[0]!));
});
afterAll(() => db.close());

const list = (query?: TaskListQuery, by = world.people.member) =>
  listTasks(db, {
    actor: session(by),
    boardId: board.boardId,
    now: NOW,
    ...(query ? { query } : {}),
  });
const titles = async (query?: TaskListQuery) => (await list(query)).tasks.map((t) => t.title);

describe("listar tareas de un tablero", () => {
  test("vista de tablero: columnas en orden, tarjetas sin subtareas ni papelera", async () => {
    const result = await list();
    expect(result.columns.map((c) => c.category)).toEqual([
      "not_started",
      "active",
      "done",
      "closed",
    ]);
    expect(result.tasks.map((t) => t.title)).toEqual(["Bravo", "alfa", "Charlie", "Delta"]);
    const bravo = result.tasks[0]!;
    expect(bravo.subtasks).toEqual({ done: 1, total: 2 });
    expect(bravo.dueGroup).toBe("overdue");
    const charlie = result.tasks[2]!;
    expect(charlie.checklist).toEqual({ done: 1, total: 2 });
    expect(charlie.tagIds).toEqual([ids["tag"]!]);
    expect(result.truncated).toBe(false);
    expect(result.today).toBe("2026-12-21");
  });

  test("vista de lista: subtareas tras su padre, filtros y orden", async () => {
    expect(await titles({ includeSubtasks: true })).toEqual([
      "Bravo",
      "Hija de Bravo",
      "Hija 2 de Bravo",
      "alfa",
      "Charlie",
      "Delta",
    ]);
    expect(await titles({ assigneeIds: [world.people.member] })).toEqual(["alfa"]);
    expect(await titles({ tagIds: [ids["tag"]!] })).toEqual(["Charlie"]);
    expect(await titles({ priorities: ["high", "urgent"] })).toEqual(["Bravo", "Charlie"]);
    expect(await titles({ categories: ["done"] })).toEqual(["Delta"]);
    expect(await titles({ columnIds: [board.columns.active] })).toEqual(["Charlie"]);
    expect(await titles({ due: ["overdue", "today"] })).toEqual(["Bravo", "alfa"]);
    expect(await titles({ due: ["week"] })).toEqual(["Charlie"]);
    expect(await titles({ due: ["none"] })).toEqual(["Delta"]);
    // Los dos días, incluidos; sin fecha, nunca.
    expect(await titles({ dueFrom: "2026-12-20", dueTo: "2026-12-21" })).toEqual(["Bravo", "alfa"]);
    expect(await titles({ dueFrom: "2026-12-22" })).toEqual(["Charlie"]);
    expect(await titles({ sort: "due" })).toEqual(["Bravo", "alfa", "Charlie", "Delta"]);
    expect(await titles({ sort: "priority", direction: "desc" })).toEqual([
      "Charlie",
      "Bravo",
      "alfa",
      "Delta",
    ]);
    expect(await titles({ sort: "title" })).toEqual(["alfa", "Bravo", "Charlie", "Delta"]);
  });

  test("dates.overdue-counts-time: el filtro cuenta la hora y no trae lo terminado como vencido", async () => {
    const other = await addBoard(db, {
      workspaceId: world.workspaces.foc,
      projectId: world.resources.project,
    });
    const add = (title: string, dueDate: string, dueTime: string | null, done = false) =>
      addTask(db, {
        workspaceId: world.workspaces.foc,
        boardId: other.boardId,
        columnId: done ? other.columns.done : other.columns.active,
        title,
        dueDate,
        ...(dueTime === null ? {} : { dueTime }),
      });
    // NOW son las 12:00 en UTC.
    await add("Ayer", "2026-12-20", null);
    await add("A las doce", "2026-12-21", "12:00");
    await add("Un minuto después", "2026-12-21", "12:01");
    await add("Sin hora", "2026-12-21", null);
    await add("Hecha ayer", "2026-12-20", null, true);
    await add("Hecha a las nueve", "2026-12-21", "09:00", true);
    const groups = async (query?: TaskListQuery) => {
      const actor = session(world.people.member);
      const { tasks } = await listTasks(db, {
        actor,
        boardId: other.boardId,
        now: NOW,
        ...(query ? { query } : {}),
      });
      return Object.fromEntries(tasks.map((task) => [task.title, task.dueGroup]));
    };
    const overdue = { Ayer: "overdue", "A las doce": "overdue" } as const;
    const today = {
      "Un minuto después": "today",
      "Sin hora": "today",
      "Hecha a las nueve": "today",
    } as const;
    expect(await groups({ due: ["overdue"] })).toEqual(overdue);
    expect(await groups({ due: ["today"] })).toEqual(today);
    expect(await groups()).toEqual({ ...overdue, ...today, "Hecha ayer": "past" });
  });

  test("por fecha descendente, la hora también desciende; sin fecha ni hora, al final", async () => {
    const other = await addBoard(db, {
      workspaceId: world.workspaces.foc,
      projectId: world.resources.project,
    });
    const base = {
      workspaceId: world.workspaces.foc,
      boardId: other.boardId,
      columnId: other.columns.active,
    };
    await addTask(db, { ...base, title: "Mañana", dueDate: "2026-12-22", dueTime: "09:00" });
    await addTask(db, { ...base, title: "Tarde", dueDate: "2026-12-22", dueTime: "17:00" });
    await addTask(db, { ...base, title: "Sin hora", dueDate: "2026-12-22" });
    await addTask(db, { ...base, title: "Sin fecha" });
    const result = await listTasks(db, {
      actor: session(world.people.member),
      boardId: other.boardId,
      query: { sort: "due", direction: "desc" },
    });
    expect(result.tasks.map((t) => t.title)).toEqual(["Tarde", "Mañana", "Sin hora", "Sin fecha"]);
    // `HH:MM`, sin los segundos que añade Postgres.
    expect(result.tasks.map((t) => t.dueTime)).toEqual(["17:00", "09:00", null, null]);
  });

  test("para el gantt: las que tienen alguna fecha y quién bloquea a quién entre ellas", async () => {
    const other = await addBoard(db, {
      workspaceId: world.workspaces.foc,
      projectId: world.resources.project,
    });
    const { boardId } = other;
    const base = {
      workspaceId: world.workspaces.foc,
      boardId,
      columnId: other.columns.active,
    };
    const add = (title: string, dates: object) =>
      addTask(db, { ...base, title, ...dates }).then(({ id }) => id);
    const one = await add("Una", { startDate: "2026-12-22" });
    const two = await add("Dos", { dueDate: "2026-12-23" });
    const undated = await add("Sin fechas", {});
    const gone = await add("Fuera", { dueDate: "2026-12-23" });
    const actor = session(world.people.owner);
    const join = (taskId: string, otherTaskId: string, relation: "blocks" | "relates_to") =>
      addDependency(db, { actor, taskId, otherTaskId, relation });
    await join(one, two, "blocks");
    await join(one, undated, "blocks");
    await join(gone, two, "blocks");
    await join(two, undated, "relates_to");
    await trashTask(db, { actor, taskId: gone });
    const read = (query: TaskListQuery) =>
      listTasks(db, { actor: session(world.people.guestView), boardId, query });
    const result = await read({ dated: true, includeLinks: true });
    // Por donde empiezan, aunque solo una tenga vencimiento.
    expect(result.tasks.map((t) => t.title)).toEqual(["Una", "Dos"]);
    expect(result.links).toEqual([{ fromTaskId: one, toTaskId: two }]);
    expect((await read({ dated: true })).links).toEqual([]);
    const back = await read({ dated: true, direction: "desc" });
    expect(back.tasks.map((t) => t.title)).toEqual(["Dos", "Una"]);
  });

  test("trash.hidden-everywhere (listado): una tarea en la papelera no sale con ningún filtro", async () => {
    for (const query of [
      {},
      { includeSubtasks: true },
      { due: ["none" as const] },
      { dueFrom: "2026-01-01", dueTo: "2027-01-01", includeSubtasks: true },
      { sort: "created" as const },
    ]) {
      expect((await list(query)).tasks.map((t) => t.id)).not.toContain(ids["Tirada"]);
    }
  });

  test("escalation.guest-task-grant-cannot-list-board: con grant de tarea, el tablero no existe", async () => {
    // guestComment tiene grant sobre «Portada», en el tablero del mundo.
    await expect(
      listTasks(db, {
        actor: session(world.people.guestComment),
        boardId: world.work.boards.tablero.boardId,
      }),
    ).rejects.toBeInstanceOf(NotFound);
    // Con grant de proyecto, sí.
    expect((await list({}, world.people.guestView)).tasks.length).toBe(4);
    await expect(list({}, world.people.outsider)).rejects.toBeInstanceOf(NotFound);
  });

  test("una consulta mal formada es Invalid; un tablero inexistente, NotFound", async () => {
    await expect(list({ sort: "nada" as "title" })).rejects.toBeInstanceOf(Invalid);
    await expect(list({ dueFrom: "2026-02-30" })).rejects.toBeInstanceOf(Invalid);
    await expect(list({ dueTo: "0000-01-01" })).rejects.toBeInstanceOf(Invalid);
    await expect(list({ assigneeIds: ["no-uuid"] })).rejects.toBeInstanceOf(Invalid);
    await expect(
      listTasks(db, { actor: session(world.people.member), boardId: crypto.randomUUID() }),
    ).rejects.toBeInstanceOf(NotFound);
    void Forbidden;
  });

  test("dice qué puede hacer quien mira y trae solo lo público de los asignados", async () => {
    const member = await list({});
    expect(member.allowed).toEqual({ write: true, manageColumns: false });
    expect((await list({}, world.people.admin)).allowed).toEqual({
      write: true,
      manageColumns: true,
    });
    expect((await list({}, world.people.guestView)).allowed).toEqual({
      write: false,
      manageColumns: false,
    });
    expect((await list({}, world.people.guestEdit)).allowed).toEqual({
      write: true,
      manageColumns: false,
    });
    expect(member.people.map((p) => p.userId)).toEqual([world.people.member]);
    expect(Object.keys(member.people[0]!).sort()).toEqual(["handle", "image", "name", "userId"]);
    expect(JSON.stringify(member.people)).not.toContain("@foco.test");
  });
});

describe("task.list-large-board", () => {
  const SIZES = { not_started: 700, active: 2, done: 600, closed: 0 } as const;
  let large: Awaited<ReturnType<typeof addBoard>>;
  beforeAll(async () => {
    const workspaceId = world.workspaces.foc;
    large = await addBoard(db, { workspaceId, projectId: world.resources.project });
    const [workspace] = await db
      .select({ next: organization.nextTaskNumber })
      .from(organization)
      .where(eq(organization.id, workspaceId));
    let number = workspace!.next;
    const rows = Object.entries(SIZES).flatMap(([category, size]) => {
      const positions = generateNKeysBetween(null, null, size);
      return positions.map((position, i) => ({
        workspaceId,
        boardId: large.boardId,
        columnId: large.columns[category as keyof typeof SIZES],
        number: number++,
        title: `${category} ${i}`,
        position,
      }));
    });
    for (let i = 0; i < rows.length; i += 500) {
      await db.insert(tasks).values(rows.slice(i, i + 500));
    }
    await db
      .update(organization)
      .set({ nextTaskNumber: number })
      .where(eq(organization.id, workspaceId));
  });

  const read = (query?: TaskListQuery) =>
    listTasks(db, {
      actor: session(world.people.member),
      boardId: large.boardId,
      now: NOW,
      ...(query ? { query } : {}),
    });
  type Large = Awaited<ReturnType<typeof read>>;
  /** Títulos de una columna, y cuántas suyas dice que faltan. */
  const column = (result: Large, category: keyof typeof SIZES) => ({
    titles: result.tasks
      .filter((task) => task.columnId === large.columns[category])
      .map((task) => task.title),
    hidden: result.columns.find((c) => c.category === category)!.hidden,
  });
  const first = (category: string, n: number) =>
    Array.from({ length: n }, (_, i) => `${category} ${i}`);

  test("ninguna columna con tareas sale vacía: la corta entera y las largas se reparten el tope", async () => {
    const result = await read();
    expect(result.truncated).toBe(true);
    expect(result.tasks).toHaveLength(LIST_LIMIT);
    expect(column(result, "active")).toEqual({ titles: first("active", 2), hidden: 0 });
    expect(column(result, "closed")).toEqual({ titles: [], hidden: 0 });
    // Las primeras de cada una, en su orden.
    for (const category of ["not_started", "done"] as const) {
      const { titles: shown, hidden } = column(result, category);
      expect(shown).toHaveLength(499);
      expect(shown).toEqual(first(category, shown.length));
      expect(hidden).toBe(SIZES[category] - shown.length);
    }
    // Y siguen llegando columna a columna, como en un tablero que cabe.
    const order = [...new Set(result.tasks.map((task) => task.columnId))];
    expect(order).toEqual([large.columns.not_started, large.columns.active, large.columns.done]);
  });

  test("de una sola columna se ven más, y lo que cabe no dice que falte nada", async () => {
    const result = await read({ columnIds: [large.columns.not_started, large.columns.active] });
    expect(result.truncated).toBe(false);
    expect(result.tasks).toHaveLength(702);
    expect(result.columns.map((c) => c.hidden)).toEqual([0, 0, 0, 0]);
  });

  test("con otro orden son las primeras de ese orden, y también dice de dónde faltan", async () => {
    const result = await read({ sort: "created", direction: "asc" });
    expect(result.truncated).toBe(true);
    expect(result.tasks.map((task) => task.title)).toEqual([
      ...first("not_started", 700),
      ...first("active", 2),
      ...first("done", 298),
    ]);
    expect(result.columns.map((c) => c.hidden)).toEqual([0, 0, 302, 0]);
  });
});

describe("campos personalizados en la lista", () => {
  test("solo vienen los pedidos y del proyecto del tablero, tal como se guardaron", async () => {
    const { project } = world.resources;
    const text = await addField(db, { projectId: project, name: "Nota" });
    const number = await addField(db, { projectId: project, name: "Coste", type: "number" });
    const foreign = await addField(db, { projectId: SPARE_RESOURCES.focProject, name: "Ajeno" });
    const taskId = ids["Bravo"]!;
    await addFieldValue(db, { taskId, fieldId: text.fieldId, value: "123" });
    await addFieldValue(db, { taskId, fieldId: number.fieldId, value: 7 });
    // De cuando la tarea estuvo en el otro proyecto.
    await addFieldValue(db, { taskId, fieldId: foreign.fieldId, value: "secreto" });
    expect((await list()).fieldValues).toEqual({});
    expect(
      (await list({ fieldIds: [text.fieldId, foreign.fieldId, crypto.randomUUID()] })).fieldValues,
    ).toEqual({ [taskId]: { [text.fieldId]: "123" } });
    // No filtra: salen también las tareas sin valor.
    expect(await titles({ fieldIds: [number.fieldId] })).toEqual(await titles());
    const many = Array.from({ length: 4 }, () => crypto.randomUUID());
    await expect(list({ fieldIds: many })).rejects.toThrow(Invalid);
  });
});
