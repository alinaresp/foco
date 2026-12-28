// A qué series les toca: las terminadas y las que han llegado a su fecha en la zona de su cuenta.
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb } from "../../../test/db";
import { createWorld } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { addTask } from "../../../test/work";
import { user } from "../../db/schema/auth";
import { recurrences } from "../../db/schema/recurrences";
import { projects, tasks } from "../../db/schema/work";
import { dueRecurrences } from "./due";
import { setRecurrence } from "./set";

test("ni en la papelera, ni en un proyecto archivado, ni antes de su día", async () => {
  const db = await createTestDb();
  try {
    const world = await createWorld(db);
    const { boardId, columns } = world.work.boards.tablero;
    const zone = (person: string, timezone: string) =>
      db.update(user).set({ timezone }).where(eq(user.id, person));
    await zone(world.people.owner, "Asia/Tokyo");
    await zone(world.people.member, "America/Los_Angeles");
    const add = async (who: string, columnId: string, mode: "done" | "date") => {
      const { id } = await addTask(db, {
        workspaceId: world.workspaces.foc,
        boardId,
        columnId,
        dueDate: "2026-01-05",
      });
      await setRecurrence(db, {
        actor: session(who),
        taskId: id,
        rrule: "FREQ=DAILY",
        mode,
        now: Temporal.Instant.from("2026-01-05T12:00:00Z"),
      });
      const [row] = await db.select().from(recurrences).where(eq(recurrences.taskId, id));
      return { taskId: id, id: row!.id };
    };
    const done = await add(world.people.owner, columns.done, "done");
    const closed = await add(world.people.owner, columns.closed, "done");
    await add(world.people.owner, columns.active, "done");
    const tokyo = await add(world.people.owner, columns.active, "date");
    const angeles = await add(world.people.member, columns.done, "date");
    const due = async (at: string) =>
      new Set(await dueRecurrences(db, { now: Temporal.Instant.from(at) }));
    const finished = [done.id, closed.id];
    expect(await due("2026-01-05T14:59:00Z")).toEqual(new Set(finished));
    // Medianoche del 6 en Tokio; en Los Ángeles faltan 17 horas.
    expect(await due("2026-01-05T15:00:00Z")).toEqual(new Set([...finished, tokyo.id]));
    expect(await due("2026-01-06T08:00:00Z")).toEqual(new Set([...finished, tokyo.id, angeles.id]));
    await db
      .update(tasks)
      .set({ deletedAt: "2026-01-06T00:00:00Z" })
      .where(eq(tasks.id, done.taskId));
    expect(await due("2026-01-05T14:59:00Z")).toEqual(new Set([closed.id]));
    await db.update(projects).set({ archivedAt: "2026-01-06T00:00:00Z" });
    expect(await due("2026-01-07T00:00:00Z")).toEqual(new Set());
  } finally {
    await db.close();
  }
});
