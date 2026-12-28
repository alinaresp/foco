// De qué tareas puede tocar avisar: abiertas, asignadas y sin avisar aún de ese vencimiento.
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb } from "../../../test/db";
import { createWorld } from "../../../test/fixtures/world";
import { addTask } from "../../../test/work";
import { dueNotices } from "../../db/schema/notifications";
import { projects, taskAssignees, tasks } from "../../db/schema/work";
import { dueReminders } from "./due";

test("ni terminadas, ni sin asignar, ni en la papelera, ni de un proyecto archivado, ni ya avisadas", async () => {
  const db = await createTestDb();
  try {
    const world = await createWorld(db);
    const { boardId, columns } = world.work.boards.tablero;
    const add = async (columnId: string, assigned = true, dueDate = "2026-01-06") => {
      const { id } = await addTask(db, {
        workspaceId: world.workspaces.foc,
        boardId,
        columnId,
        dueDate,
      });
      if (assigned) {
        await db.insert(taskAssignees).values({ taskId: id, userId: world.people.member });
      }
      return id;
    };
    const open = await add(columns.active);
    const told = await add(columns.not_started);
    const trashed = await add(columns.active);
    await add(columns.done);
    await add(columns.closed);
    await add(columns.active, false);
    await add(columns.active, true, "2026-01-08");
    const due = async () =>
      new Set(await dueReminders(db, { now: Temporal.Instant.from("2026-01-05T15:00:00Z") }));
    expect(await due()).toEqual(new Set([open, told, trashed]));

    await db.insert(dueNotices).values({
      taskId: told,
      userId: world.people.member,
      dueDate: "2026-01-06",
    });
    await db.update(tasks).set({ deletedAt: "2026-01-05T00:00:00Z" }).where(eq(tasks.id, trashed));
    expect(await due()).toEqual(new Set([open]));
    // Ahora vence a una hora: es otro vencimiento.
    await db.update(tasks).set({ dueTime: "12:00" }).where(eq(tasks.id, told));
    expect(await due()).toEqual(new Set([open, told]));
    await db.update(projects).set({ archivedAt: "2026-01-05T00:00:00Z" });
    expect(await due()).toEqual(new Set());
  } finally {
    await db.close();
  }
});
