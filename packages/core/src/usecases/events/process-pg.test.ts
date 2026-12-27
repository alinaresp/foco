// race.notify-while-workspace-deleted, race.notify-while-transferred y
// race.notify-while-creating-subtask: avisar mientras cambia el recurso. Con Postgres de verdad: hacen falta dos conexiones.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { desc, eq, sql } from "drizzle-orm";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { createPgTestDb, waitForBlockedBy } from "../../../test/pg";
import { organization } from "../../db/schema/auth";
import { events } from "../../db/schema/events";
import { notifications } from "../../db/schema/notifications";
import { tasks } from "../../db/schema/work";
import { createComment } from "../comments/create";
import { processEvent } from "./process";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
let world: World;
beforeAll(async () => {
  db = await createPgTestDb();
  world = await createWorld(db as unknown as Parameters<typeof createWorld>[0]);
});
afterAll(() => db.close());

/** Una mención a quien solo llega a la tarea por el proyecto, y su evento. */
async function mention(): Promise<string> {
  await createComment(db, {
    actor: session(world.people.owner),
    taskId: world.work.tasks.texto.id,
    bodyMd: "Hola, @guest_edit",
  });
  const [event] = await db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.type, "comment.created"))
    .orderBy(desc(events.seq))
    .limit(1);
  return event!.id;
}

test("race.notify-while-creating-subtask: ninguno de los dos se interbloquea", async () => {
  const eventId = await mention();
  let processing: Promise<unknown> | undefined;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '10s'`);
    // Como `createTask`: primero el padre y después el contador del workspace.
    await tx
      .select()
      .from(tasks)
      .where(eq(tasks.id, world.work.tasks.texto.id))
      .for("no key update");
    processing = processEvent(db, { eventId });
    await waitForBlockedBy(db, tx);
    await tx
      .update(organization)
      .set({ nextTaskNumber: sql`${organization.nextTaskNumber} + 1` })
      .where(eq(organization.id, world.workspaces.foc));
  });
  expect(await processing).toBe("processed");
  expect(await db.delete(notifications).returning()).toHaveLength(1);
}, 30_000);

test("race.notify-while-transferred: se decide con el proyecto en el que acaba", async () => {
  const eventId = await mention();
  const { interno } = world.work.boards;
  let processing: Promise<unknown> | undefined;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '10s'`);
    await tx
      .update(tasks)
      .set({ boardId: interno.boardId, columnId: interno.columns.active })
      .where(eq(tasks.id, world.work.tasks.texto.id));
    processing = processEvent(db, { eventId });
    await waitForBlockedBy(db, tx);
  });
  expect(await processing).toBe("processed");
  expect(await db.select().from(notifications)).toEqual([]);
}, 30_000);

test("race.notify-while-workspace-deleted: el borrado termina y el job, sin fallar", async () => {
  const eventId = await mention();
  let processing: Promise<unknown> | undefined;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '10s'`);
    // Como `deleteWorkspace`: primero el workspace y después, en cascada, lo suyo.
    const { foc } = world.workspaces;
    await tx.select().from(organization).where(eq(organization.id, foc)).for("update");
    processing = processEvent(db, { eventId });
    await waitForBlockedBy(db, tx);
    await tx.delete(organization).where(eq(organization.id, foc));
  });
  expect(await processing).toBe("skipped");
}, 30_000);
