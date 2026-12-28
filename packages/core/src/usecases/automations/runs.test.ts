import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { addAutomation, lastEvent } from "../../../test/automations";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { addTask } from "../../../test/work";
import { automationRuns } from "../../db/schema/automations";
import { tasks } from "../../db/schema/work";
import { Forbidden, Invalid, NotFound } from "../../errors";
import { RUNS_PER_PAGE } from "../../schemas/automation";
import { moveTask } from "../tasks/move";
import { runAutomation } from "./run";
import { listAutomationRuns } from "./runs";

let db: TestDb;
let world: World;
let automationId: string;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  automationId = await addAutomation(db, {
    projectId: world.resources.project,
    createdBy: world.people.owner,
    rule: {
      trigger: { type: "column_changed", to: null },
      conditions: [],
      actions: [{ type: "comment", template: "Hola" }],
    },
  });
});
afterAll(() => db.close());

const read = (
  actor = session(world.people.admin),
  before: string | null = null,
  id = automationId,
) => listAutomationRuns(db, { actor, automationId: id, before });

test("de la última a la primera, por páginas; la de una tarea que ya no existe se queda sin ella", async () => {
  const { boardId, columns } = world.work.boards.tablero;
  const actor = session(world.people.owner);
  const { id: taskId } = await addTask(db, {
    workspaceId: world.workspaces.foc,
    boardId,
    columnId: columns.not_started,
    title: "Pintar",
  });
  for (let n = 0; n <= RUNS_PER_PAGE; n += 1) {
    const columnId = n % 2 === 0 ? columns.active : columns.not_started;
    await moveTask(db, { actor, taskId, columnId });
    await runAutomation(db, { automationId, eventId: await lastEvent(db, "task.moved") });
  }
  const first = await read();
  expect(first.runs).toHaveLength(RUNS_PER_PAGE);
  expect(first.runs[0]).toMatchObject({
    outcome: "done",
    reason: null,
    task: { key: expect.stringMatching(/^FOC-\d+$/), title: "Pintar" },
  });
  expect(first.timeZone).toBeString();
  const second = await read(undefined, first.before);
  expect(second.runs).toHaveLength(1);
  expect(second.before).toBeNull();
  const ids = [...first.runs, ...second.runs].map(({ runId }) => runId);
  expect(ids).toEqual(ids.toSorted().toReversed());

  const [run] = await db.select().from(automationRuns).where(eq(automationRuns.id, ids[0]!));
  await db.delete(tasks).where(eq(tasks.id, run!.taskId!));
  expect((await read()).runs[0]!.task).toBeNull();
});

test("solo owner y admin con sesión; la de un proyecto ajeno no existe", async () => {
  const { people, spare } = world;
  for (const actor of [session(people.member), session(people.guestEdit), token(people.owner)]) {
    await expect(read(actor)).rejects.toBeInstanceOf(Forbidden);
  }
  await expect(read(session(people.outsider))).rejects.toBeInstanceOf(NotFound);
  const theirs = await addAutomation(db, {
    projectId: spare.otrProject,
    createdBy: people.outsider,
    rule: {},
  });
  for (const id of [theirs, crypto.randomUUID(), "x"]) {
    await expect(read(undefined, null, id)).rejects.toBeInstanceOf(NotFound);
  }
  await expect(read(undefined, "x")).rejects.toBeInstanceOf(Invalid);
});
