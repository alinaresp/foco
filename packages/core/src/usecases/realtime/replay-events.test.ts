// realtime.replayEvents: qué recibe quien reconecta con su último evento (TRD §8, D23).
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, SPARE_RESOURCES, type World } from "../../../test/fixtures/world";
import { events } from "../../db/schema/events";
import { parseStored, storedColumns } from "../../events/outbox";
import { eventChannels } from "../../realtime/channels";
import { REPLAY_LIMIT } from "../../realtime/protocol";
import { relatedTaskChannels } from "./related-task-channels";
import { type Replay, replayEvents } from "./replay-events";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  // Los eventos no se borran (hay un trigger que lo impide): solo aquí, para partir de cero.
  await db.execute(sql`SET session_replication_role = replica`);
  await db.execute(sql`DELETE FROM events`);
  await db.execute(sql`SET session_replication_role = DEFAULT`);
});

type Row = Pick<typeof events.$inferInsert, "type" | "payload"> &
  Partial<typeof events.$inferInsert>;

/** Un evento confirmado hace `ago` segundos. */
async function put(ago: number, row: Row) {
  const [stored] = await db
    .insert(events)
    .values({
      workspaceId: world.workspaces.foc,
      actorId: world.people.owner,
      actorClient: "web",
      createdAt: sql`now() - make_interval(secs => ${ago})`,
      ...row,
    })
    .returning({ id: events.id });
  return stored!.id;
}

const boards = () => world.work.boards;
const tasks = () => world.work.tasks;
const updated = (title: string) => ({ title, changes: { title } });
/** Un cambio de «portada», en el tablero compartido. */
const change = (ago: number, title: string) =>
  put(ago, {
    type: "task.updated",
    projectId: world.resources.project,
    boardId: boards().tablero.boardId,
    taskId: tasks().portada.id,
    payload: updated(title),
  });

const replay = (who: keyof World["people"], channel: string, since: string, sinceAt?: string) =>
  replayEvents(db, {
    userId: world.people[who],
    scopes: null,
    onlyWorkspaceId: null,
    channel,
    since,
    sinceAt,
  });
const boardOf = (name: "tablero" | "interno") => `board:${boards()[name].boardId}`;
const RESYNC: Replay = { kind: "replay", events: [], resync: true };
const ids = (found: Awaited<ReturnType<typeof replay>>) =>
  found.kind === "replay" ? found.events.map((event) => event.id) : found.kind;
const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString();

test("lo posterior al último recibido, y lo de los 30 s anteriores por si se confirmó tarde", async () => {
  await change(100, "Fuera de la ventana");
  const late = await change(85, "Confirmada tarde");
  const since = await change(60, "La última recibida");
  const next = await change(10, "Perdida");
  const found = await replay("member", boardOf("tablero"), since);
  expect(ids(found)).toEqual([late, next]);
  expect(found).toMatchObject({ resync: false });
});

test("ws.since-with-foreign-event-id: un `since` de otro canal u otro workspace pide recargar", async () => {
  const mine = await change(20, "Del tablero");
  await change(10, "Después");
  const internal = await put(20, {
    type: "board.renamed",
    projectId: SPARE_RESOURCES.focProject,
    boardId: boards().interno.boardId,
    payload: { name: "Interno" },
  });
  const foreign = await put(20, {
    type: "workspace.renamed",
    workspaceId: world.workspaces.otr,
    actorId: world.people.outsider,
    payload: { name: "Ajeno" },
  });
  for (const since of [internal, foreign, crypto.randomUUID()]) {
    expect(await replay("member", boardOf("tablero"), since, at(60))).toEqual(RESYNC);
  }
  // `sinceAt` no abre nada: ni en `user:` si el evento existe y es de otro canal.
  expect(await replay("member", `user:${world.people.member}`, mine, at(60))).toEqual(RESYNC);
  // Y el canal que no se puede leer no se pone al día.
  const outsider = await replay("outsider", boardOf("tablero"), mine);
  expect(outsider).toEqual({ kind: "lost" });
  expect(await replay("member", `board:${crypto.randomUUID()}`, mine)).toEqual({ kind: "lost" });
});

test("ws.since-replay-abuse: un `since` muy antiguo, o demasiados pendientes, pide recargar", async () => {
  const old = await change(25 * 3600, "De ayer");
  await change(10, "De ahora");
  expect(await replay("member", boardOf("tablero"), old)).toEqual(RESYNC);

  const since = await change(50, "Última");
  await db.insert(events).values(
    Array.from({ length: REPLAY_LIMIT - 1 }, () => ({
      type: "task.updated",
      workspaceId: world.workspaces.foc,
      projectId: world.resources.project,
      boardId: boards().tablero.boardId,
      taskId: tasks().portada.id,
      actorId: world.people.owner,
      actorClient: "web",
      payload: updated("Una más"),
    })),
  );
  expect(ids(await replay("member", boardOf("tablero"), since))).toHaveLength(REPLAY_LIMIT);
  await change(0, "La que pasa del límite");
  expect(await replay("member", boardOf("tablero"), since)).toEqual(RESYNC);
});

test("attachments.draft-event-private: un adjunto sin publicar no sale por ningún canal", async () => {
  const since = await change(20, "Última");
  const hija = tasks().boceto.id;
  for (const taskId of [tasks().portada.id, hija]) {
    const eventId = await put(10, {
      type: "attachment.uploaded",
      projectId: world.resources.project,
      boardId: boards().tablero.boardId,
      taskId,
      payload: { title: "Portada", attachmentId: crypto.randomUUID() },
    });
    const [row] = await db.select(storedColumns).from(events).where(eq(events.id, eventId));
    const event = parseStored(row!);
    if (typeof event === "string") throw new Error(event);
    expect(eventChannels(event)).toEqual([]);
    const open = () => [`task:${tasks().portada.id}`];
    expect(await relatedTaskChannels(db, { event, open })).toEqual([]);
  }
  for (const channel of [
    boardOf("tablero"),
    `task:${tasks().portada.id}`,
    `project:${world.resources.project}`,
    `ws:${world.workspaces.foc}`,
  ]) {
    const found = await replay("owner", channel, since);
    expect(found).toEqual({ kind: "replay", events: [], resync: false });
  }
});

test("una fecha imposible en `sinceAt` no rompe la consulta", async () => {
  const me = `user:${world.people.member}`;
  for (const sinceAt of ["0000-01-01T00:00:00Z", "9999-12-31T23:59:59Z", undefined]) {
    expect(await replay("member", me, crypto.randomUUID(), sinceAt)).toEqual(RESYNC);
  }
});

test("una transferencia llega por el origen: a un guest sin el destino, solo `task.left`", async () => {
  const since = await change(20, "Antes");
  // «nómina» vive en el proyecto interno; viene del tablero compartido.
  const moved = await put(10, {
    type: "task.transferred",
    projectId: SPARE_RESOURCES.focProject,
    boardId: boards().interno.boardId,
    taskId: tasks().nomina.id,
    payload: {
      title: "Nómina",
      fromProjectId: world.resources.project,
      fromBoardId: boards().tablero.boardId,
      columnId: boards().interno.columns.not_started,
      position: "a0",
      subtasks: 0,
    },
  });
  for (const channel of [boardOf("tablero"), `project:${world.resources.project}`]) {
    const guest = await replay("guestView", channel, since);
    expect(guest).toEqual({
      kind: "replay",
      resync: false,
      events: [
        {
          id: moved,
          seq: expect.any(Number),
          createdAt: expect.any(String),
          type: "task.left",
          taskId: tasks().nomina.id,
          boardId: boards().tablero.boardId,
        },
      ],
    });
    const member = await replay("member", channel, since);
    expect(member).toMatchObject({ events: [{ id: moved, type: "task.transferred" }] });
  }
});

test("la subtarea se entera de lo que le pasó con su padre, y de nada más de él", async () => {
  const mine = await put(30, {
    type: "task.updated",
    projectId: world.resources.project,
    boardId: boards().tablero.boardId,
    taskId: tasks().boceto.id,
    payload: updated("Boceto"),
  });
  await change(20, "Solo del padre");
  const trashed = await put(10, {
    type: "task.trashed",
    projectId: world.resources.project,
    boardId: boards().tablero.boardId,
    taskId: tasks().portada.id,
    payload: { title: "Portada", subtasks: 1 },
  });
  const found = await replay("member", `task:${tasks().boceto.id}`, mine);
  expect(found).toMatchObject({
    events: [{ id: trashed, type: "task.parent_changed", taskId: tasks().boceto.id }],
    resync: false,
  });
  expect(found).not.toHaveProperty("events.0.payload");
});

test("la tarea padre se pone al día de lo que cambió en sus subtareas", async () => {
  const since = await change(30, "Portada");
  const changed = await put(10, {
    type: "task.updated",
    projectId: world.resources.project,
    boardId: boards().tablero.boardId,
    taskId: tasks().boceto.id,
    payload: updated("Boceto"),
  });
  // Con un grant solo de la tarea: no puede oír el tablero.
  const found = await replay("guestComment", `task:${tasks().portada.id}`, since);
  expect(found).toMatchObject({
    events: [{ id: changed, type: "task.subtask_changed", taskId: tasks().portada.id }],
    resync: false,
  });
  // El aviso también vale como último recibido.
  expect(await replay("guestComment", `task:${tasks().portada.id}`, changed)).toMatchObject({
    resync: false,
  });
});

test("realtime.workspace-deleted-replayed-on-reconnect: también si el `since` se borró", async () => {
  const deleted = (ago: number, memberIds: string[], key = "DEL") =>
    put(ago, {
      type: "workspace.deleted",
      workspaceId: null,
      payload: { workspaceId: crypto.randomUUID(), key, memberIds },
    });
  const { member, admin } = world.people;
  const first = await deleted(60, [member]);
  const second = await deleted(10, [member, admin]);
  await deleted(5, [admin], "OTR");
  const me = `user:${member}`;
  const found = await replay("member", me, first);
  expect(found).toMatchObject({
    events: [{ id: second, type: "workspace.deleted", key: "DEL" }],
    resync: false,
  });
  expect(JSON.stringify(found)).not.toContain(admin);
  // El último recibido se fue con la cascada: desde su instante, y además recargar.
  const gone = await replay("member", me, crypto.randomUUID(), at(20));
  expect([ids(gone), gone]).toMatchObject([[second], { resync: true }]);
  // Solo el dueño del canal.
  expect(await replay("admin", me, first)).toEqual({ kind: "lost" });
});

test("adv.pomodoro.stats-hide-lost-access: al reconectar, los de foco de la cuenta, sin lo que ya no ve", async () => {
  const me = world.people.guestView;
  const focus = (
    ago: number,
    actorId: string,
    task: { id: string; projectId: string; boardId: string } | null,
  ) =>
    put(ago, {
      type: "pomodoro.started",
      actorId,
      workspaceId: task === null ? null : world.workspaces.foc,
      projectId: task?.projectId ?? null,
      boardId: task?.boardId ?? null,
      taskId: task?.id ?? null,
      payload: {
        sessionId: crypto.randomUUID(),
        kind: "focus",
        plannedMinutes: 25,
        cycleIndex: 1,
        elapsedMs: 0,
        task: task === null ? null : { key: "FOC-9", title: "Secreto" },
      },
    });
  const shared = {
    id: tasks().portada.id,
    projectId: world.resources.project,
    boardId: boards().tablero.boardId,
  };
  const hidden = {
    id: tasks().nomina.id,
    projectId: SPARE_RESOURCES.focProject,
    boardId: boards().interno.boardId,
  };
  const since = await focus(60, me, null);
  const seen = await focus(20, me, shared);
  const lost = await focus(15, me, hidden);
  const foreign = await focus(10, world.people.member, shared);
  // El de otra cuenta no es de este canal, ni como último recibido.
  expect(await replay("guestView", `user:${me}`, foreign)).toEqual(RESYNC);
  const found = await replay("guestView", `user:${me}`, since);
  expect([ids(found), found]).toMatchObject([
    [seen, lost],
    {
      resync: false,
      events: [
        { taskId: shared.id, payload: { task: { title: "Secreto" } } },
        { taskId: null, workspaceId: null, payload: { task: { visible: false } } },
      ],
    },
  ]);
  expect(JSON.stringify(found)).not.toContain(hidden.id);
});

test("ws.focus-private-to-owner: al reconectar tampoco sale quién está en foco, ni llena el tope", async () => {
  const { portada } = tasks();
  const focus = (ago: number, type: "pomodoro.started" | "pomodoro.completed") =>
    put(ago, {
      type,
      actorId: world.people.member,
      workspaceId: world.workspaces.foc,
      projectId: world.resources.project,
      boardId: boards().tablero.boardId,
      taskId: portada.id,
      payload: {
        sessionId: crypto.randomUUID(),
        kind: "focus",
        plannedMinutes: 25,
        cycleIndex: 1,
        elapsedMs: 0,
        task: { key: "FOC-9", title: "Secreto" },
      },
    });
  const since = await change(60, "Antes");
  const started = await focus(50, "pomodoro.started");
  for (let i = 0; i < REPLAY_LIMIT; i += 1) await focus(40, "pomodoro.started");
  const done = await focus(20, "pomodoro.completed");
  const last = await change(10, "Portada");
  for (const channel of [
    `ws:${world.workspaces.foc}`,
    `project:${world.resources.project}`,
    `board:${boards().tablero.boardId}`,
  ]) {
    const found = await replay("owner", channel, since);
    expect([ids(found), found]).toMatchObject([[last], { resync: false }]);
    // Tampoco vale como último recibido: diría que existe.
    expect(await replay("owner", channel, started)).toEqual(RESYNC);
  }
  const task = `task:${portada.id}`;
  const found = await replay("owner", task, since);
  expect([ids(found), found]).toMatchObject([
    [done, last],
    { resync: false, events: [{ type: "task.time_changed", taskId: portada.id }, {}] },
  ]);
  expect(JSON.stringify(found)).not.toContain(world.people.member);
  expect(JSON.stringify(found)).not.toContain("Secreto");
  // El aviso sí es el último recibido de quien lo tiene.
  expect(ids(await replay("owner", task, done))).toEqual([last]);
});

test("ws.archived-reaches-task: al reconectar, que se archivó el proyecto de la tarea", async () => {
  const { portada, nomina } = tasks();
  const archived = (
    ago: number,
    type: "project.archived" | "project.unarchived",
    project: string,
  ) => put(ago, { type, projectId: project, payload: {} });
  const since = await change(60, "Antes");
  const first = await archived(20, "project.archived", world.resources.project);
  await archived(18, "project.archived", SPARE_RESOURCES.focProject);
  const second = await archived(15, "project.unarchived", world.resources.project);
  const found = await replay("guestComment", `task:${portada.id}`, since);
  expect([ids(found), found]).toMatchObject([
    [first, second],
    {
      resync: false,
      events: [
        { type: "task.project_changed", taskId: portada.id },
        { type: "task.project_changed", taskId: portada.id },
      ],
    },
  ]);
  // El aviso no nombra el proyecto, y vale como último recibido.
  expect(JSON.stringify(found)).not.toContain(world.resources.project);
  expect(ids(await replay("guestComment", `task:${portada.id}`, first))).toEqual([second]);
  expect(await replay("member", `task:${nomina.id}`, first)).toEqual(RESYNC);
});

/** «portada» llega al tablero compartido desde otro, con su subtarea. */
const transferred = (ago: number, fromBoard: "tablero" | "interno", fromProjectId: string) =>
  put(ago, {
    type: "task.transferred",
    projectId: world.resources.project,
    boardId: boards().tablero.boardId,
    taskId: tasks().portada.id,
    payload: {
      title: "Portada",
      fromBoardId: boards()[fromBoard].boardId,
      fromProjectId,
      columnId: boards().tablero.columns.active,
      position: "a0",
      subtasks: 1,
    },
  });

test("ws.archived-reaches-task: lo que le pasó al proyecto antes de llegar la tarea no es suyo", async () => {
  const { portada, boceto } = tasks();
  const project = world.resources.project;
  const since = await change(60, "Antes");
  const before = await put(20, { type: "project.archived", projectId: project, payload: {} });
  const moved = await transferred(15, "interno", SPARE_RESOURCES.focProject);
  const after = await put(10, { type: "project.unarchived", projectId: project, payload: {} });
  // Su subtarea llegó con ella.
  for (const { id } of [portada, boceto]) {
    const channel = `task:${id}`;
    expect(ids(await replay("member", channel, moved)), channel).toEqual([after]);
    expect(await replay("member", channel, before), channel).toEqual(RESYNC);
  }
  expect(ids(await replay("member", `task:${portada.id}`, since))).toEqual([moved, after]);
});

test("ws.archived-reaches-task: pasar a otro tablero del mismo proyecto no calla lo anterior", async () => {
  const { portada, boceto } = tasks();
  const project = world.resources.project;
  const first = await put(20, { type: "project.archived", projectId: project, payload: {} });
  const second = await put(15, { type: "project.unarchived", projectId: project, payload: {} });
  const moved = await transferred(10, "tablero", project);
  for (const { id } of [portada, boceto]) {
    expect(ids(await replay("member", `task:${id}`, first))).toEqual([second, moved]);
  }
});

test("un token sin `read`: lo que no puede recibir no llena el tope ni sirve de `since`", async () => {
  const me = world.people.outsider;
  const channel = `user:${me}`;
  const focus = (ago: number) =>
    put(ago, {
      type: "pomodoro.resumed",
      actorId: me,
      workspaceId: null,
      payload: {
        sessionId: crypto.randomUUID(),
        kind: "focus",
        plannedMinutes: 25,
        cycleIndex: 1,
        elapsedMs: 0,
        task: null,
      },
    });
  const since = await focus(60);
  const hidden = {
    type: "workspace.deleted" as const,
    workspaceId: null,
    payload: { workspaceId: crypto.randomUUID(), key: "DEL", memberIds: [me] },
  };
  const gone = await put(50, hidden);
  for (let i = 0; i < REPLAY_LIMIT; i += 1) await put(40, hidden);
  const next = await focus(10);
  const as = (scopes: readonly ("read" | "pomodoro")[], from: string) =>
    replayEvents(db, { userId: me, scopes, onlyWorkspaceId: null, channel, since: from });
  const found = await as(["pomodoro"], since);
  expect([ids(found), found]).toMatchObject([[next], { resync: false }]);
  expect(await as(["pomodoro"], gone)).toEqual(RESYNC);
  expect(await as(["read"], since)).toEqual(RESYNC);
});

test("realtime.guest-hears-own-grants: también al reconectar, con los tags de donde es guest", async () => {
  const me = world.people.guestComment;
  const channel = `user:${me}`;
  const resource = { resourceType: "task", resourceId: tasks().portada.id };
  const grant = (ago: number, userId: string) =>
    put(ago, { type: "grant.created", payload: { userId, ...resource, level: "edit" } });
  const since = await grant(60, me);
  await grant(20, world.people.guestView);
  const own = await grant(15, me);
  const payload = { tagId: "0190a000-0000-7000-8000-0000000000f1", name: "Secreto" };
  const tag = await put(10, { type: "tag.created", payload });
  await put(8, { type: "tag.created", workspaceId: world.workspaces.otr, payload });
  const found = await replay("guestComment", channel, since);
  expect(ids(found)).toEqual([own, tag]);
  expect(found).toMatchObject({
    events: [{ type: "grant.own_changed" }, { type: "tag.list_changed" }],
  });
  expect(JSON.stringify(found)).not.toMatch(/Secreto|resourceId|payload/);
  // Al equipo, los tags le llegan por el canal del workspace.
  const mine = await grant(12, world.people.member);
  expect(ids(await replay("member", `user:${world.people.member}`, mine))).toEqual([]);
  // Un token sin `read` no recibe ninguno.
  expect(
    await replayEvents(db, {
      userId: me,
      scopes: ["pomodoro"],
      onlyWorkspaceId: null,
      channel,
      since: own,
    }),
  ).toEqual(RESYNC);
});

test("los avisos de una cuenta, también al reconectar, y ninguno de otra", async () => {
  const { member: me, admin } = world.people;
  const notice = (ago: number, userId: string) =>
    put(ago, {
      type: "notification.created",
      actorId: null,
      actorClient: "system",
      payload: { notificationId: crypto.randomUUID(), userId },
    });
  const since = await notice(60, me);
  await notice(20, admin);
  const own = await notice(10, me);
  const found = await replay("member", `user:${me}`, since);
  expect(ids(found)).toEqual([own]);
  expect(JSON.stringify(found)).not.toMatch(/notificationId|workspaceId/);
  // Por el del workspace no pasa ninguno, ni cuenta para ponerse al día.
  expect(await replay("member", `ws:${world.workspaces.foc}`, own)).toEqual(RESYNC);
  const input = {
    userId: me,
    scopes: ["pomodoro" as const],
    onlyWorkspaceId: null,
    channel: `user:${me}`,
    since: own,
  };
  expect(await replayEvents(db, input)).toEqual(RESYNC);
});

test("ws.token-workspace-bound: de otro workspace, ni que el evento existe ni los datos del foco", async () => {
  const { foc, otr } = world.workspaces;
  const me = world.people.member;
  const focus = (ago: number) =>
    put(ago, {
      type: "pomodoro.completed",
      workspaceId: null,
      actorId: me,
      payload: {
        sessionId: crypto.randomUUID(),
        kind: "focus",
        plannedMinutes: 25,
        cycleIndex: 1,
        elapsedMs: 1_234_567,
        task: null,
      },
    });
  const foreign = await put(20, {
    type: "workspace.renamed",
    workspaceId: otr,
    payload: { name: "Ajeno" },
  });
  const ended = await focus(10);
  const ask = (since: string, sinceAt?: string) =>
    replayEvents(db, {
      userId: me,
      scopes: ["read", "pomodoro"],
      onlyWorkspaceId: foc,
      channel: `user:${me}`,
      since,
      sinceAt,
    });
  for (const sinceAt of [at(60), undefined]) {
    expect(await ask(foreign, sinceAt)).toEqual(await ask(crypto.randomUUID(), sinceAt));
  }
  const found = await ask(foreign, at(60));
  expect(ids(found)).toEqual([ended]);
  expect(found.kind === "replay" && Object.keys(found.events[0]!).toSorted()).toEqual([
    "createdAt",
    "id",
    "seq",
    "type",
  ]);
});

test("ws.guest-hears-tags-and-columns: las columnas del tablero de la tarea, desde que llegó a él", async () => {
  const { portada } = tasks();
  const column = (ago: number, board: "tablero" | "interno") =>
    put(ago, {
      type: "column.renamed",
      projectId: world.resources.project,
      boardId: boards()[board].boardId,
      payload: { columnId: boards()[board].columns.active, name: "Secreto" },
    });
  const since = await change(60, "Antes");
  await column(25, "tablero");
  const moved = await transferred(20, "interno", world.resources.project);
  const after = await column(15, "tablero");
  await column(10, "interno");
  const found = await replay("guestComment", `task:${portada.id}`, since);
  expect(ids(found)).toEqual([moved, after]);
  expect(found).toMatchObject({ events: [{}, { type: "task.column_changed" }] });
  expect(JSON.stringify(found)).not.toContain("Secreto");
});

test("ws.guest-hears-trash: también al reconectar, solo lo de su tarea", async () => {
  const me = world.people.guestComment;
  const { portada, boceto, nomina } = tasks();
  const trashed = (ago: number, taskId: string) =>
    put(ago, { type: "task.trashed", taskId, payload: { title: "Secreto", subtasks: 0 } });
  const since = await put(60, {
    type: "grant.created",
    payload: { userId: me, resourceType: "task", resourceId: portada.id, level: "edit" },
  });
  const own = await trashed(20, portada.id);
  const child = await trashed(18, boceto.id);
  await trashed(16, nomina.id);
  const purged = await put(14, {
    type: "task.purged",
    taskId: crypto.randomUUID(),
    payload: { title: "Secreto", subtasks: 0, parentId: portada.id },
  });
  const uncommented = (ago: number, taskId: string, parentId: string | null = null) =>
    put(ago, {
      type: "comment.deleted",
      taskId,
      payload: { title: "Secreto", commentId: crypto.randomUUID(), parentId },
    });
  const comment = await uncommented(12, portada.id);
  // El padre de un comentario es otro comentario: aunque coincida con su tarea, no es cosa suya.
  const foreign = await uncommented(10, nomina.id, portada.id);
  const found = await replay("guestComment", `user:${me}`, since);
  expect(ids(found)).toEqual([own, child, purged, comment]);
  const trash = { type: "task.list_changed" };
  expect(found).toMatchObject({
    events: [trash, trash, trash, { type: "comment.list_changed" }],
  });
  expect(JSON.stringify(found)).not.toMatch(/Secreto|taskId|payload/);
  expect(await replay("guestComment", `user:${me}`, foreign)).toEqual(RESYNC);
  // Por el canal de la tarea, que cambió una subtarea aunque ya no exista.
  const byTask = await replay("guestComment", `task:${portada.id}`, own);
  expect(ids(byTask)).toEqual([child, purged, comment]);
  const subtask = { type: "task.subtask_changed" };
  expect(byTask).toMatchObject({ events: [subtask, subtask, { type: "comment.deleted" }] });
});
