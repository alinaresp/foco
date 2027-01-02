// ws.replay-matches-live: qué evento llega a qué canal está escrito dos veces, en vivo (`eventChannels` y
// `relatedTaskChannels`) y al reconectar (`replayEvents`). Con cada tipo del catálogo, en cada canal y
// para cada persona, tiene que llegar lo mismo.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { asc, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { events } from "../../db/schema/events";
import type { EventPayload, EventType } from "../../events/catalog";
import { parseStored, storedColumns, type StoredEvent } from "../../events/outbox";
import { eventChannels } from "../../realtime/channels";
import type { RealtimeEvent } from "../../realtime/protocol";
import { eventForScopes, eventWithin } from "../../realtime/scopes";
import type { Scope } from "../../tokens/values";
import { filterRecipients } from "./filter-recipients";
import { relatedTaskChannels } from "./related-task-channels";
import { replayEvents } from "./replay-events";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

type Row = typeof events.$inferInsert;
type Place = Pick<Row, "workspaceId" | "projectId" | "boardId" | "taskId">;
type Payloads = { [T in EventType]: EventPayload<T>[] };

const id = () => crypto.randomUUID();

/** Un payload de cada tipo, o varios si de él depende a quién llega. Un tipo nuevo no compila sin el suyo. */
function payloads(): Payloads {
  const { people, resources, work } = world;
  const title = "Portada";
  const name = "Nombre";
  const item = { title, checklistId: id(), itemId: id() };
  const comment = { title, commentId: id(), parentId: null };
  const rule = { automationId: id(), name };
  const other = { title, relation: "blocks" as const, otherTaskId: work.tasks.nomina.id };
  const focus = {
    sessionId: id(),
    kind: "focus" as const,
    plannedMinutes: 25,
    cycleIndex: 0,
    elapsedMs: 60_000,
    task: { key: "FOC-1", title },
  };
  // Alguien del equipo, un guest de un proyecto y otro de una tarea.
  const whom = [people.member, people.guestView, people.guestComment];
  const project = { resourceType: "project" as const, resourceId: resources.project };
  return {
    "workspace.created": [{ key: "FOC", name }],
    "workspace.renamed": [{ name }],
    "workspace.ownership_transferred": [{ fromUserId: people.owner, toUserId: people.admin }],
    "workspace.deleted": [{ workspaceId: id(), key: "DEL", memberIds: whom }],
    "invitation.created": [{ invitationId: id(), role: "member", grant: null, replacedIds: [] }],
    "invitation.canceled": [{ invitationId: id() }],
    "invitation.resent": [{ invitationId: id() }],
    "invitation.accepted": [{ invitationId: id(), userId: people.member }],
    "member.joined": whom.map((userId) => ({ userId, role: "guest" })),
    "member.removed": whom.map((userId) => ({ userId, role: "guest" })),
    "member.role_changed": whom.map((userId) => ({ userId, from: "admin", to: "member" })),
    "grant.created": whom.map((userId) => ({ userId, ...project, level: "view" })),
    "grant.revoked": whom.map((userId) => ({ userId, ...project })),
    "project.created": [{ name, slug: "nombre" }],
    "project.renamed": [{ name }],
    "project.archived": [{}],
    "project.unarchived": [{}],
    "folder.created": [{ folderId: id(), name }],
    "folder.renamed": [{ folderId: id(), name }],
    "folder.deleted": [{ folderId: id() }],
    "board.created": [{ name, slug: "nombre", folderId: null, columns: [] }],
    "board.renamed": [{ name }],
    "board.moved": [{ folderId: null }],
    "board.deleted": [{}],
    "tag.created": [{ tagId: id(), name }],
    "tag.renamed": [{ tagId: id(), name }],
    "tag.deleted": [{ tagId: id(), name }],
    "field.created": [{ fieldId: id(), name, type: "text" }],
    "field.updated": [{ fieldId: id(), name }],
    "field.deleted": [{ fieldId: id(), name }],
    "automation.created": [rule],
    "automation.updated": [{ ...rule, enabled: true }],
    "automation.deleted": [rule],
    "automation.paused": [rule],
    "automation.ran": [{ ...rule, title, reason: null }],
    "automation.due": [{ automationId: id(), trigger: "schedule", title, cron: "0 9 * * *" }],
    "automation.notified": [{ title, userIds: whom }],
    "column.created": [{ columnId: id(), name, category: "active", position: "a5" }],
    "column.renamed": [{ columnId: id(), name }],
    "column.moved": [{ columnId: id(), position: "a5" }],
    "column.category_changed": [{ columnId: id(), category: "done" }],
    "column.deleted": [{ columnId: id(), targetColumnId: null, movedTasks: 0 }],
    "task.created": [null, work.tasks.portada.id].map((parentId) => ({
      key: "FOC-9",
      number: 9,
      title,
      columnId: id(),
      parentId,
      position: "a5",
    })),
    "task.updated": [{ title, changes: { priority: "high" } }],
    "task.assignees_changed": [{ title, added: whom, removed: [] }],
    "task.tag_added": [{ title, tagId: id(), name }],
    "task.tag_removed": [{ title, tagId: id(), name }],
    "task.field_changed": [{ title, fieldId: id(), name }],
    "task.dependency_added": [other],
    "task.dependency_removed": [other],
    "task.recurrence_set": [{ title }],
    "task.recurrence_cleared": [{ title }],
    "task.recurred": [{ title }],
    "task.due_soon": [{ title, dueDate: "2026-12-28", dueTime: null, userIds: whom }],
    "checklist.created": [{ title, checklistId: id(), name }],
    "checklist.renamed": [{ title, checklistId: id(), name }],
    "checklist.deleted": [{ title, checklistId: id() }],
    "checklist.item_added": [item],
    "checklist.item_updated": [{ ...item, done: true }],
    "checklist.item_deleted": [item],
    "comment.created": [{ ...comment, mentioned: [people.member] }],
    "comment.updated": [{ ...comment, mentioned: [] }],
    "comment.deleted": [comment],
    "attachment.uploaded": [{ title, attachmentId: id() }],
    "attachment.removed": [{ title, attachmentId: id() }],
    "task.watching_changed": [{ title, userId: people.member, watching: true }],
    "task.transferred": [work.boards.interno, work.boards.campana].map(({ boardId }) => ({
      title,
      fromProjectId:
        boardId === work.boards.interno.boardId ? world.spare.focProject : resources.project,
      fromBoardId: boardId,
      columnId: id(),
      position: "a5",
      subtasks: 1,
    })),
    "task.trashed": [{ title, subtasks: 1 }],
    "task.purged": [null, work.tasks.portada.id].map((parentId) => ({
      title,
      parentId,
      subtasks: 0,
    })),
    "task.restored": [{ title, columnId: id(), position: "a5", subtasks: 1 }],
    "task.moved": [{ title, fromColumnId: null, toColumnId: id(), position: "a5" }],
    "notification.created": whom.map((userId) => ({ notificationId: id(), userId })),
    "notification.read": whom.map((userId) => ({ userId })),
    "notification.settings_changed": whom.map((userId) => ({
      userId,
      changes: { mention: false },
    })),
    "pomodoro.started": [focus],
    "pomodoro.paused": [focus],
    "pomodoro.resumed": [focus],
    "pomodoro.completed": [focus],
    "pomodoro.abandoned": [focus],
    "pomodoro.settings_changed": [{ changes: { focusMinutes: 30 } }],
  };
}

const TASK_TYPES = /^(task|checklist|comment|attachment)\.|^automation\.(ran|due|notified)$/;

/** Dónde ocurre: donde alguien llega por el proyecto, por la tarea o por su padre, y donde ningún guest. */
function placesOf(type: EventType, payload: unknown): Place[] {
  const { boards, tasks } = world.work;
  const workspaceId = world.workspaces.foc;
  const shared = { workspaceId, projectId: world.resources.project };
  const hidden = { workspaceId, projectId: world.spare.focProject };
  const tablero = { ...shared, boardId: boards.tablero.boardId };
  const general = { ...hidden, boardId: boards.interno.boardId };
  const inTasks = [
    { ...tablero, taskId: tasks.portada.id },
    { ...tablero, taskId: tasks.boceto.id },
    { ...tablero, taskId: tasks.texto.id },
    { ...general, taskId: tasks.nomina.id },
  ];
  if (type === "workspace.deleted" || type === "notification.read") return [{}];
  if (type === "notification.settings_changed" || type === "pomodoro.settings_changed") return [{}];
  if (type.startsWith("pomodoro.")) return [{}, ...inTasks];
  // Ya sin fila.
  if (type === "task.purged") return [{ ...tablero, taskId: id() }];
  if (type === "task.transferred") {
    // De un tablero a él mismo no hay transferencia.
    const from = (payload as EventPayload<"task.transferred">).fromBoardId;
    return inTasks.filter(({ boardId }) => boardId !== from);
  }
  if (TASK_TYPES.test(type)) return inTasks;
  if (/^(board|column)\./.test(type)) return [tablero, general];
  if (/^(project|folder|field|automation)\./.test(type)) return [shared, hidden];
  return [{ workspaceId }];
}

/** Todo el catálogo. Las transferencias van antes: un cambio del proyecto o de las columnas anterior a que
 * llegara la tarea no era suyo, y al reconectar no se cuenta. */
function catalogue(): Row[] {
  const { member, guestView, guestComment } = world.people;
  const rows = Object.entries(payloads()).flatMap(([type, list]) =>
    list.flatMap((payload) =>
      placesOf(type as EventType, payload).flatMap((place) => {
        // Los de foco son de quien los hizo.
        const actors = type.startsWith("pomodoro.") ? [member, guestView, guestComment] : [member];
        return actors.map((actorId): Row => ({
          type,
          payload,
          actorId,
          actorClient: "web",
          ...place,
        }));
      }),
    ),
  );
  const moved = (row: Row) => (row.type === "task.transferred" ? 0 : 1);
  return rows.toSorted((a, b) => moved(a) - moved(b));
}

/** Quién escucha un canal, y el evento suyo desde el que reconecta. `scopes`, los de un token. */
interface Listener {
  channel: string;
  since: Row;
  people: string[];
  scopes: readonly Scope[] | null;
  onlyWorkspaceId: string | null;
}

/** Los canales del mundo; el de cada cuenta, también con un token que solo lee sus focos. */
function listenersOf(): Listener[] {
  const { people, work, resources, spare, workspaces } = world;
  const everyone = Object.values(people);
  const base = { workspaceId: workspaces.foc, actorId: people.owner, actorClient: "web" as const };
  const name = { name: "Desde aquí" };
  const change = { title: "Desde aquí", changes: { priority: "low" } };
  const [first, second] = [work.boards.tablero, work.boards.interno];
  const sessions = [
    {
      channel: `ws:${workspaces.foc}`,
      since: { ...base, type: "workspace.renamed", payload: name },
      people: everyone,
    },
    ...[resources.project, spare.focProject].map((projectId) => ({
      channel: `project:${projectId}`,
      since: { ...base, projectId, type: "project.renamed", payload: name },
      people: everyone,
    })),
    ...[first, second, work.boards.campana].map(({ boardId }) => ({
      channel: `board:${boardId}`,
      since: { ...base, boardId, type: "board.renamed", payload: name },
      people: everyone,
    })),
    ...[work.tasks.portada, work.tasks.boceto, work.tasks.texto, work.tasks.nomina].map((task) => ({
      channel: `task:${task.id}`,
      since: { ...base, taskId: task.id, type: "task.updated", payload: change },
      people: everyone,
    })),
    ...everyone.map((userId) => ({
      channel: `user:${userId}`,
      since: {
        actorId: userId,
        actorClient: "web" as const,
        type: "notification.read",
        payload: { userId },
      },
      people: [userId],
    })),
  ].map((one) => ({ ...one, scopes: null, onlyWorkspaceId: null }));
  const credentials = [
    { scopes: ["pomodoro" as const], onlyWorkspaceId: null },
    // ws.token-workspace-bound: del suyo, todo lo de su cuenta; de otro, nada.
    { scopes: ["read" as const, "pomodoro" as const], onlyWorkspaceId: world.workspaces.foc },
    { scopes: ["read" as const, "pomodoro" as const], onlyWorkspaceId: world.workspaces.otr },
  ];
  const tokens = credentials.flatMap((credential) =>
    everyone.map((userId) => ({
      channel: `user:${userId}`,
      since: {
        actorId: userId,
        actorClient: "cli" as const,
        type: "pomodoro.settings_changed",
        payload: { changes: { focusMinutes: 20 } },
      },
      people: [userId],
      ...credential,
    })),
  );
  return [...sessions, ...tokens];
}

test("ws.replay-matches-live: cada tipo de evento llega igual en vivo y al reconectar", async () => {
  const listeners = listenersOf();
  const peopleOf = new Map(listeners.map(({ channel, people }) => [channel, people]));
  const names = [...peopleOf.keys()];
  const nameOf = new Map(Object.entries(world.people).map(([name, userId]) => [userId, name]));
  const all = catalogue();
  const wrong: string[] = [];
  const delivered = new Set<string>();
  // Por tandas: con más de `REPLAY_LIMIT` en un canal, se recarga en vez de reenviar.
  const size = 120;
  const transfers = all.filter(({ type }) => type === "task.transferred");
  const rest = all.slice(transfers.length);
  for (let start = 0; start < rest.length; start += size) {
    // Los eventos no se borran (hay un trigger que lo impide): solo aquí, para partir de cero.
    await db.execute(sql`SET session_replication_role = replica`);
    await db.execute(sql`DELETE FROM events`);
    await db.execute(sql`SET session_replication_role = DEFAULT`);
    const since = await db
      .insert(events)
      .values(listeners.map((one) => one.since))
      .returning({ id: events.id });
    await db.insert(events).values([...transfers, ...rest.slice(start, start + size)]);
    const stored = (await db.select(storedColumns).from(events).orderBy(asc(events.seq))).map(
      parseStored,
    );
    const invalid = stored.filter((event) => typeof event === "string");
    expect(invalid).toEqual([]);
    const list = stored as StoredEvent[];

    /** `canal persona` → lo que le llega en vivo, en orden y con lo repetido. */
    const live = new Map<string, { stored: StoredEvent; event: RealtimeEvent }[]>();
    for (const event of list) {
      const related = await relatedTaskChannels(db, { event, open: () => names });
      // Sin quitar repetidos, como el worker: saldría dos veces.
      for (const channel of [...eventChannels(event), ...related]) {
        const userIds = peopleOf.get(channel);
        if (userIds === undefined) continue;
        const outcomes = await filterRecipients(db, { event, channel, userIds });
        for (const [userId, outcome] of outcomes) {
          if (outcome.kind !== "event") continue;
          const key = `${channel} ${userId}`;
          live.set(key, [...(live.get(key) ?? []), { stored: event, event: outcome.event }]);
        }
      }
    }
    for (const [index, { channel, people, scopes, onlyWorkspaceId }] of listeners.entries()) {
      const from = since[index]!.id;
      for (const userId of people) {
        const replay = await replayEvents(db, {
          userId,
          scopes,
          onlyWorkspaceId,
          channel,
          since: from,
        });
        const who = `${channel.split(":")[0]} a ${nameOf.get(userId)}${scopes === null ? "" : " con token"}`;
        if (replay.kind === "replay" && replay.resync) wrong.push(`${who}: resync`);
        // Los dos pasan por los scopes del socket al salir.
        const seen = (found: readonly RealtimeEvent[]) =>
          found
            .filter(({ id: eventId }) => eventId !== from)
            .flatMap((event) => eventForScopes(channel, event, scopes) ?? []);
        const now = seen(
          (live.get(`${channel} ${userId}`) ?? []).flatMap(
            ({ stored, event }) => eventWithin(stored, event, onlyWorkspaceId) ?? [],
          ),
        );
        if (onlyWorkspaceId === world.workspaces.otr) {
          const said = JSON.stringify(now);
          if (said.includes(world.workspaces.foc) || /"type":"(?!pomodoro)/.test(said)) {
            wrong.push(`${who}: le llega algo de otro workspace`);
          }
        }
        const then = seen(replay.kind === "lost" ? [] : replay.events);
        for (const event of list) {
          const same = ({ id: eventId }: RealtimeEvent) => eventId === event.id;
          const [here, there] = [now.filter(same), then.filter(same)];
          if (here.length > 0) delivered.add(event.type);
          if (Bun.deepEquals(here, there)) continue;
          const types = [here, there].map(
            (some) => some.map(({ type }) => type).join("+") || "nada",
          );
          wrong.push(`${event.type} por ${who}: ${types.join(" ≠ ")}`);
        }
      }
    }
  }
  expect([...new Set(wrong)]).toEqual([]);
  // La comparación no está vacía: solo lo de un adjunto sin publicar no sale por ningún sitio.
  const silent = Object.keys(payloads()).filter((type) => !delivered.has(type));
  expect(silent).toEqual(["attachment.uploaded", "attachment.removed"]);
}, 60_000);
