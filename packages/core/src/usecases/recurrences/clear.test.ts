// Dejar de repetir: la tarea se queda y ya no crea otra.
import { expect, test } from "bun:test";
import { createTestDb } from "../../../test/db";
import { createWorld } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { recurrences } from "../../db/schema/recurrences";
import { clearRecurrence } from "./clear";
import { setRecurrence } from "./set";

test("la quita quien puede escribir en el proyecto; si no se repite, no pasa nada", async () => {
  const db = await createTestDb();
  try {
    const world = await createWorld(db);
    const taskId = world.work.tasks.portada.id;
    const actor = session(world.people.member);
    await setRecurrence(db, { actor, taskId, rrule: "FREQ=DAILY", mode: "done" });
    await expect(
      clearRecurrence(db, { actor: session(world.people.guestView), taskId }),
    ).rejects.toMatchObject({ name: "Forbidden" });
    await clearRecurrence(db, { actor, taskId });
    expect(await db.$count(recurrences)).toBe(0);
    await clearRecurrence(db, { actor, taskId });
  } finally {
    await db.close();
  }
});
