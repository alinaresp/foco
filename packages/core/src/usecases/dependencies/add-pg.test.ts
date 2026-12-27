// deps.cycle-detection-property con dos conexiones: cada una pone la mitad del ciclo y ninguna ve la otra.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { createPgTestDb, waitForBlockedBy } from "../../../test/pg";
import { taskDependencies } from "../../db/schema/dependencies";
import { grants } from "../../db/schema/grants";
import { tasks } from "../../db/schema/work";
import { transferTask } from "../tasks/transfer";
import { addDependency } from "./add";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
let world: World;
beforeAll(async () => {
  db = await createPgTestDb({ max: 8 });
  world = await createWorld(db);
});
afterAll(() => db.close());

test("deps.cycle-detection-property: tres a la vez que cerrarían un ciclo, y una no entra", async () => {
  const { portada, texto, anuncio } = world.work.tasks;
  const actor = session(world.people.member);
  const ring = [
    [portada.id, texto.id],
    [texto.id, anuncio.id],
    [anuncio.id, portada.id],
  ] as const;
  for (let round = 0; round < 10; round += 1) {
    await db.delete(taskDependencies);
    const results = await Promise.allSettled(
      ring.map(([taskId, otherTaskId]) =>
        addDependency(db, { actor, taskId, otherTaskId, relation: "blocks" }),
      ),
    );
    const failed = results.filter((result) => result.status === "rejected");
    expect(failed.map(({ reason }) => reason.reason)).toEqual(["dependency_cycle"]);
  }
}, 60_000);

test("unir una tarea con su subtarea mientras se transfiere no se cruza", async () => {
  const { portada, boceto } = world.work.tasks;
  const { tablero, campana } = world.work.boards;
  const actor = session(world.people.member);
  for (let round = 0; round < 10; round += 1) {
    await db.delete(taskDependencies);
    const boardId = (round % 2 === 0 ? campana : tablero).boardId;
    const [moved, joined] = await Promise.allSettled([
      transferTask(db, { actor, taskId: portada.id, boardId }),
      addDependency(db, { actor, taskId: boceto.id, otherTaskId: portada.id, relation: "blocks" }),
    ]);
    expect(moved.status).toBe("fulfilled");
    // Si se adelantó la transferencia, se avisa para repetirlo; nunca un bloqueo mutuo.
    if (joined.status === "rejected") expect(joined.reason.reason).toBe("task_changed");
  }
}, 60_000);

test("quien va a la papelera o pierde el acceso mientras se espera ya no se une", async () => {
  const { texto, anuncio } = world.work.tasks;
  const userId = world.people.guestEdit;
  const add = () =>
    addDependency(db, {
      actor: session(userId),
      taskId: texto.id,
      otherTaskId: anuncio.id,
      relation: "blocks",
    }).then(
      () => null,
      (error: Error & { reason?: string }) => error.reason ?? error.name,
    );
  await db.delete(taskDependencies);
  let pending: ReturnType<typeof add> | undefined;
  await db.transaction(async (tx) => {
    await tx
      .update(tasks)
      .set({ deletedAt: sql`now()` })
      .where(eq(tasks.id, anuncio.id));
    pending = add();
    await waitForBlockedBy(db, tx);
  });
  expect(await pending).toBe("task_trashed");
  await db.update(tasks).set({ deletedAt: null }).where(eq(tasks.id, anuncio.id));

  await db.transaction(async (tx) => {
    const turn = `foco.dependencies:${world.workspaces.foc}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${turn}, 0))`);
    await tx
      .delete(grants)
      .where(and(eq(grants.userId, userId), eq(grants.workspaceId, world.workspaces.foc)));
    pending = add();
    await waitForBlockedBy(db, tx);
  });
  expect(await pending).toBe("NotFound");
  expect(await db.select().from(taskDependencies)).toEqual([]);
});
