// La bitácora del workspace: todo lo que pasa en él, para su equipo. activity.guest-sees-only-granted.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { ACTIVITY_PER_PAGE } from "../../activity/values";
import type { Actor } from "../../auth/can";
import { user } from "../../db/schema/auth";
import { events } from "../../db/schema/events";
import { tasks, taskAssignees } from "../../db/schema/work";
import { Invalid, NotFound } from "../../errors";
import { createColumn } from "../columns/create";
import { startFocus } from "../focus/start";
import { createInvitation } from "../invitations/create";
import { removeMember } from "../members/remove";
import { archiveProject } from "../projects/archive";
import { createProject } from "../projects/create";
import { createTask } from "../tasks/create";
import { moveTask } from "../tasks/move";
import { trashTask } from "../tasks/trash";
import { updateTask } from "../tasks/update";
import { workspaceActivity } from "./workspace";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const read = (who: WorldPerson = "member", before?: string | null) =>
  workspaceActivity(db, {
    actor: session(world.people[who]),
    workspaceId: world.workspaces.foc,
    ...(before === undefined ? {} : { before }),
  });
const newTask = async (title: string) =>
  createTask(db, {
    actor: session(world.people.member),
    boardId: world.work.boards.tablero.boardId,
    title,
  });

describe("activity.guest-sees-only-granted: la del workspace no existe para un guest", () => {
  test("ni para quien no es miembro", async () => {
    for (const who of ["guestView", "guestComment", "guestEdit", "outsider"] as const) {
      expect([who, await read(who).catch((error: unknown) => error)]).toEqual([
        who,
        expect.any(NotFound),
      ]);
    }
    const missing = workspaceActivity(db, {
      actor: session(world.people.owner),
      workspaceId: crypto.randomUUID(),
    });
    await expect(missing).rejects.toBeInstanceOf(NotFound);
  });
});

test("quién, qué, dónde y con qué cliente, lo último primero", async () => {
  const agent: Actor = {
    via: "token",
    userId: world.people.member,
    onlyWorkspaceId: null,
    tokenId: crypto.randomUUID(),
    client: "mcp",
    clientLabel: "Claude Code",
    scopes: ["read", "write"],
    activeWorkspaceId: world.workspaces.foc,
  };
  const { taskId, key } = await newTask("Con historia");
  const { tablero } = world.work.boards;
  await db.insert(taskAssignees).values({ taskId: taskId, userId: world.people.member });
  await moveTask(db, { actor: agent, taskId, columnId: tablero.columns.done });
  await updateTask(db, {
    actor: session(world.people.owner),
    taskId,
    changes: { title: "Con otra historia", dueDate: "2036-12-20", dueTime: "10:00" },
  });
  const { projectId } = await createProject(db, {
    actor: session(world.people.owner),
    workspaceId: world.workspaces.foc,
    name: "Cocina",
  });
  await archiveProject(db, { actor: session(world.people.owner), projectId });
  const { entries, before, timeZone } = await read();
  expect([before, timeZone]).toEqual([null, expect.any(String)]);
  const shown = entries.slice(0, 5).map(({ eventId: _e, createdAt: _c, ...entry }) => entry);
  const plain = { client: "web", clientLabel: null, task: null, projectName: null, fields: [] };
  expect(shown).toMatchObject([
    { ...plain, kind: "project.archived", actorName: "owner", projectName: "Cocina", details: [] },
    {
      ...plain,
      kind: "project.created",
      actorName: "owner",
      projectName: "Cocina",
      details: ["Cocina"],
    },
    {
      ...plain,
      kind: "task.updated",
      actorName: "owner",
      task: { key, title: "Con otra historia", purged: false },
      details: [],
      fields: ["title", "due"],
    },
    {
      ...plain,
      kind: "task.moved",
      actorName: "member",
      client: "mcp",
      clientLabel: "Claude Code",
      task: { key, title: "Con historia", purged: false },
      details: [expect.any(String)],
    },
    {
      ...plain,
      kind: "task.created",
      actorName: "member",
      // El título de entonces.
      task: { key, title: "Con historia", purged: false },
    },
  ]);
});

test("ni foco ni avisos de nadie, y lo de personas solo a quien las gestiona, sin su email", async () => {
  const owner = session(world.people.owner);
  await startFocus(db, { actor: session(world.people.member), kind: "focus" });
  await createInvitation(db, {
    actor: owner,
    workspaceId: world.workspaces.foc,
    email: "secreto@foco.test",
    role: "member",
  });
  const kinds = async (who: WorldPerson) =>
    new Set((await read(who)).entries.map(({ kind }) => String(kind)));
  expect(await kinds("owner")).toContain("invitation.created");
  expect(await kinds("admin")).toContain("invitation.created");
  expect(await kinds("member")).not.toContain("invitation.created");
  // Un token de quien las gestiona tampoco puede gestionarlas.
  const byToken = await workspaceActivity(db, {
    actor: {
      via: "token",
      userId: world.people.owner,
      onlyWorkspaceId: null,
      tokenId: crypto.randomUUID(),
      client: "cli",
      scopes: ["read"],
      activeWorkspaceId: world.workspaces.foc,
    },
    workspaceId: world.workspaces.foc,
  });
  expect(byToken.entries.map(({ kind }) => kind)).not.toContain("invitation.created");
  for (const who of ["owner", "member"] as const) {
    const list = await read(who);
    expect(list.entries.some(({ kind }) => /^(pomodoro|notification)\./.test(kind))).toBe(false);
    expect(JSON.stringify(list)).not.toContain("secreto@");
  }
});

test("la baja de alguien dice de quién; una cuenta que ya no existe no rompe su historial", async () => {
  await removeMember(db, {
    actor: session(world.people.owner),
    workspaceId: world.workspaces.foc,
    userId: world.people.guestEdit,
  });
  expect((await read()).entries[0]).toMatchObject({
    kind: "member.removed",
    actorName: "owner",
    details: ["guestEdit"],
  });
  await db.delete(user).where(eq(user.id, world.people.guestEdit));
  expect((await read()).entries[0]).toMatchObject({ kind: "member.removed", details: [] });
});

test("una tarea purgada sigue, con su clave y su título, y se dice que ya no está", async () => {
  const { taskId, key } = await newTask("Efímera");
  await trashTask(db, { actor: session(world.people.member), taskId });
  expect((await read()).entries[0]!.task).toEqual({ key, title: "Efímera", purged: false });
  await db.delete(tasks).where(eq(tasks.id, taskId));
  const [trashed, created] = (await read()).entries;
  expect([trashed!.kind, created!.kind]).toEqual(["task.trashed", "task.created"]);
  for (const entry of [trashed, created]) {
    expect(entry!.task).toEqual({ key, title: "Efímera", purged: true });
  }
});

test("por páginas hacia atrás, sin repetir ni saltarse ninguno", async () => {
  for (let n = 0; n < ACTIVITY_PER_PAGE; n += 1) {
    await createColumn(db, {
      actor: session(world.people.owner),
      boardId: world.work.boards.interno.boardId,
      name: `Columna ${n}`,
      category: "active",
    });
  }
  const seen: string[] = [];
  let before: string | null = null;
  do {
    const page = await read("owner", before);
    seen.push(...page.entries.map(({ eventId }) => eventId));
    before = page.before;
  } while (before !== null);
  const all = await db
    .select({ id: events.id, type: events.type })
    .from(events)
    .where(eq(events.workspaceId, world.workspaces.foc))
    .orderBy(events.seq);
  const wanted = all.filter(({ type }) => !/^(pomodoro|notification)\./.test(type));
  expect(seen).toEqual(wanted.map(({ id }) => id).toReversed());
  expect(seen.length).toBeGreaterThan(ACTIVITY_PER_PAGE);
  await expect(read("owner", "x")).rejects.toBeInstanceOf(Invalid);
  // El de otro workspace no dice nada de cuándo fue.
  expect((await read("owner", crypto.randomUUID())).entries).toEqual([]);
});
