// Eliminar para siempre a mano: trash.purge-rejects-token-auth, trash.purge-requires-manage y
// trash.purge-keeps-events.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, inArray, sql } from "drizzle-orm";
import { addAttachment, publishAttachment } from "../../../test/attachments";
import { addComment } from "../../../test/comments";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { attachmentRemovals, attachments } from "../../db/schema/attachments";
import { invitation } from "../../db/schema/auth";
import { comments } from "../../db/schema/comments";
import { events } from "../../db/schema/events";
import { grants } from "../../db/schema/grants";
import { projects, tasks } from "../../db/schema/work";
import { Conflict, Forbidden, NotFound } from "../../errors";
import { workspaceActivity } from "../activity/workspace";
import { startFocus } from "../focus/start";
import { pomodoroSessions } from "../../db/schema/focus";
import { createInvitation } from "../invitations/create";
import { createTask } from "./create";
import { purgeTask } from "./purge";
import { restoreTask } from "./restore";
import { trashTask } from "./trash";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const owner = () => session(world.people.owner);
const create = (title: string, parentId?: string) =>
  createTask(db, {
    actor: owner(),
    boardId: world.work.boards.tablero.boardId,
    title,
    ...(parentId === undefined ? {} : { parentId }),
  });
/** A la papelera, y la marca de ese envío. */
const discard = async (taskId: string) => {
  const { trashedAt } = await trashTask(db, { actor: owner(), taskId });
  return { taskId, trashedAt: trashedAt! };
};
const exists = async (taskId: string) =>
  (await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, taskId))).length === 1;

describe("quién", () => {
  test("trash.purge-rejects-token-auth: ni con todos los scopes ni siendo owner", async () => {
    const { taskId, trashedAt } = await discard((await create("Con token")).taskId);
    const before = await eventState(db);
    for (const client of ["cli", "mcp"] as const) {
      const actor = {
        via: "token" as const,
        userId: world.people.owner,
        onlyWorkspaceId: null,
        tokenId: crypto.randomUUID(),
        client,
        scopes: ["read", "write", "pomodoro"] as const,
        activeWorkspaceId: world.workspaces.foc,
      };
      await expect(purgeTask(db, { actor, taskId, trashedAt })).rejects.toBeInstanceOf(Forbidden);
    }
    expect([await exists(taskId), await eventState(db)]).toEqual([true, before]);
  });

  test("tampoco una automatización de un owner, aunque su papel lo permita", async () => {
    const { taskId, trashedAt } = await discard((await create("Automática")).taskId);
    const before = await eventState(db);
    const actor = {
      via: "automation" as const,
      userId: world.people.owner,
      workspaceId: world.workspaces.foc,
      automationId: crypto.randomUUID(),
    };
    await expect(purgeTask(db, { actor, taskId, trashedAt })).rejects.toBeInstanceOf(Forbidden);
    expect([await exists(taskId), await eventState(db)]).toEqual([true, before]);
  });

  test("trash.purge-requires-manage: ni member ni guest; quien no la ve, como si no existiera", async () => {
    const { taskId, trashedAt } = await discard((await create("Sin permiso")).taskId);
    const before = await eventState(db);
    for (const [who, error] of [
      ["member", Forbidden],
      ["guestView", Forbidden],
      ["guestComment", NotFound],
      ["outsider", NotFound],
    ] as const satisfies [WorldPerson, unknown][]) {
      const denied = await purgeTask(db, {
        actor: session(world.people[who]),
        taskId,
        trashedAt,
      }).catch((caught: unknown) => caught);
      expect([who, denied]).toEqual([who, expect.any(error)]);
    }
    expect([await exists(taskId), await eventState(db)]).toEqual([true, before]);
    await purgeTask(db, { actor: session(world.people.admin), taskId, trashedAt });
    expect(await exists(taskId)).toBe(false);
  });

  test("solo lo que está en la papelera", async () => {
    const { taskId } = await create("Viva");
    const denied = purgeTask(db, { actor: owner(), taskId, trashedAt: "0" });
    await expect(denied).rejects.toEqual(new Conflict("task_not_trashed"));
    expect(await exists(taskId)).toBe(true);
  });

  test("race.purge-confirmed-other-trashing: confirmar un envío no elimina uno posterior", async () => {
    const first = await discard((await create("De ida y vuelta")).taskId);
    await restoreTask(db, { actor: owner(), taskId: first.taskId });
    const second = await discard(first.taskId);
    const before = await eventState(db);
    await expect(purgeTask(db, { actor: owner(), ...first })).rejects.toEqual(
      new Conflict("trashed_again"),
    );
    expect([await exists(first.taskId), await eventState(db)]).toEqual([true, before]);
    await purgeTask(db, { actor: owner(), ...second });
    expect(await exists(first.taskId)).toBe(false);
  });
});

test("trash.purge-keeps-events: se va con lo suyo; la bitácora y el tiempo de foco se quedan", async () => {
  const { taskId, key } = await create("Con de todo");
  const child = await create("Hija", taskId);
  const authorId = world.people.member;
  const commentId = await addComment(db, { taskId, authorId, bodyMd: "Hola" });
  const file = await addAttachment(db, {
    workspaceId: world.workspaces.foc,
    taskId,
    uploadedBy: authorId,
  });
  await publishAttachment(db, file.id, commentId);
  await startFocus(db, { actor: session(authorId), kind: "focus", taskId });
  await createInvitation(db, {
    actor: owner(),
    workspaceId: world.workspaces.foc,
    email: "pendiente@foco.test",
    role: "guest",
    grant: { resourceType: "task", resourceId: child.taskId, level: "view" },
  });
  await db.insert(grants).values({
    userId: world.people.guestComment,
    workspaceId: world.workspaces.foc,
    resourceType: "task",
    resourceId: taskId,
    level: "view",
    grantedBy: world.people.owner,
  });
  const { trashedAt } = await discard(taskId);
  const history = () =>
    db
      .select({ type: events.type })
      .from(events)
      .where(inArray(events.taskId, [taskId, child.taskId]))
      .orderBy(events.seq);
  const before = await history();

  await expectEmits(db, purgeTask, { actor: owner(), taskId: key, trashedAt }, [
    "task.purged",
    "grant.revoked",
    "invitation.canceled",
  ]);

  expect([await exists(taskId), await exists(child.taskId)]).toEqual([false, false]);
  expect(await db.select().from(comments).where(eq(comments.id, commentId))).toEqual([]);
  expect(await db.select().from(attachments).where(eq(attachments.id, file.id))).toEqual([]);
  // El archivo se borra después, con la limpieza.
  expect(
    (await db.select().from(attachmentRemovals)).map(({ storageKey }) => storageKey),
  ).toContain(file.storageKey);
  expect(await db.select().from(grants).where(eq(grants.resourceId, taskId))).toEqual([]);
  expect(
    await db
      .select({ status: invitation.status })
      .from(invitation)
      .where(eq(invitation.email, "pendiente@foco.test")),
  ).toEqual([{ status: "canceled" }]);
  expect(
    await db
      .select({ taskId: pomodoroSessions.taskId })
      .from(pomodoroSessions)
      .where(eq(pomodoroSessions.userId, authorId)),
  ).toEqual([{ taskId: null }]);
  expect(await history()).toEqual([...before, { type: "task.purged" }]);
  const { entries } = await workspaceActivity(db, {
    actor: session(authorId),
    workspaceId: world.workspaces.foc,
  });
  expect(entries[0]).toMatchObject({
    kind: "task.purged",
    actorName: "owner",
    task: { key, title: "Con de todo", purged: true },
  });
  const again = purgeTask(db, { actor: owner(), taskId, trashedAt });
  await expect(again).rejects.toBeInstanceOf(NotFound);
});

test("de un proyecto archivado también", async () => {
  const { taskId, trashedAt } = await discard((await create("Archivada")).taskId);
  const inProject = eq(projects.id, world.resources.project);
  await db
    .update(projects)
    .set({ archivedAt: sql`now()` })
    .where(inProject);
  await purgeTask(db, { actor: owner(), taskId, trashedAt });
  await db.update(projects).set({ archivedAt: null }).where(inProject);
  expect(await exists(taskId)).toBe(false);
});
