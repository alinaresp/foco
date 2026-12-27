// race.purge-while-restored: restaurar una tarea justo cuando toca eliminarla. Quien llega primero gana y
// nadie espera al otro en círculo. race.purge-while-granted: dar acceso a la tarea a la vez no deja un
// acceso a algo que ya no existe. Con Postgres de verdad: hacen falta dos conexiones.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { createWorld, type World } from "../../../test/fixtures/world";
import { newAccount, session } from "../../../test/invitations";
import { createPgTestDb, waitForBackend } from "../../../test/pg";
import { organization } from "../../db/schema/auth";
import { grants } from "../../db/schema/grants";
import { tasks } from "../../db/schema/work";
import { NotFound } from "../../errors";
import { acceptInvitation } from "../invitations/accept";
import { createInvitation } from "../invitations/create";
import { createTask } from "../tasks/create";
import { purgeTask } from "../tasks/purge";
import { trashTask } from "../tasks/trash";
import { purgeTrash } from "./purge";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
let world: World;
beforeAll(async () => {
  // Si una espera a la otra, falla en vez de quedarse colgado.
  db = await createPgTestDb({ sessionSql: "SET statement_timeout = '10s'" });
  world = await createWorld(db as unknown as Parameters<typeof createWorld>[0]);
});
afterAll(() => db.close());

test("race.purge-while-restored: la que se está cambiando y la de un workspace que se borra se saltan", async () => {
  const { portada, factura, nomina } = world.work.tasks;
  await db.update(tasks).set({ deletedAt: sql`now() - interval '31 days'` });
  const restored = eq(tasks.id, portada.id);
  await db.transaction(async (tx) => {
    await tx
      .select()
      .from(organization)
      .where(eq(organization.id, world.workspaces.otr))
      .for("update");
    await tx.update(tasks).set({ deletedAt: null }).where(restored);
    expect(await purgeTrash(db, { batch: 100 })).toBeGreaterThan(0);
  });
  const left = (await db.select({ id: tasks.id }).from(tasks)).map(({ id }) => id);
  expect(left).toContain(portada.id);
  expect(left).toContain(factura.id);
  expect(left).not.toContain(nomina.id);
  await purgeTrash(db, { batch: 100 });
  expect(await db.select({ id: tasks.id }).from(tasks)).toEqual([{ id: portada.id }]);
}, 30_000);

/** Una tarea nueva, cómo compartirla y cuántos accesos hay a ella. */
async function shared() {
  const actor = session(world.people.owner);
  const { taskId } = await createTask(db, {
    actor,
    boardId: world.work.boards.tablero.boardId,
    title: "Compartida",
  });
  const share = (email: string) =>
    createInvitation(db, {
      actor,
      workspaceId: world.workspaces.foc,
      email,
      role: "guest",
      grant: { resourceType: "task", resourceId: taskId, level: "view" },
    });
  const accesses = () =>
    db.$count(grants, and(eq(grants.resourceType, "task"), eq(grants.resourceId, taskId)));
  return { actor, taskId, share, accesses };
}

/** Escribir un acceso tarda: quien elimina llega con él sin confirmar. */
async function withSlowGrants(run: () => Promise<void>) {
  await db.execute(sql`CREATE FUNCTION test_slow_grant() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(0.5); RETURN NEW; END $$`);
  await db.execute(sql`CREATE TRIGGER test_slow_grant BEFORE INSERT ON grants
    FOR EACH ROW EXECUTE FUNCTION test_slow_grant()`);
  try {
    await run();
  } finally {
    await db.execute(sql`DROP FUNCTION test_slow_grant() CASCADE`);
  }
}

test("race.purge-while-granted: aceptar una invitación a la tarea mientras se elimina", async () => {
  const { actor, taskId, share, accesses } = await shared();
  const guest = await newAccount(db as unknown as Parameters<typeof newAccount>[0]);
  const invited = await share(guest.email);
  if (invited.outcome !== "invited") throw new Error("se esperaba una invitación");
  const { trashedAt } = await trashTask(db, { actor, taskId });
  await withSlowGrants(async () => {
    const accepting = acceptInvitation(db, {
      actor: session(guest.id),
      invitationId: invited.invitationId,
    });
    await waitForBackend(db, "PgSleep");
    await Promise.all([accepting, purgeTask(db, { actor, taskId, trashedAt: trashedAt! })]);
  });
  expect(await accesses()).toBe(0);
}, 30_000);

test("race.purge-while-granted: dar acceso a quien ya es guest mientras se elimina", async () => {
  const { actor, taskId, share, accesses } = await shared();
  await withSlowGrants(async () => {
    const granting = share("guest_view@foco.test");
    await waitForBackend(db, "PgSleep");
    const { trashedAt } = await trashTask(db, { actor, taskId });
    await Promise.all([granting, purgeTask(db, { actor, taskId, trashedAt: trashedAt! })]);
  });
  expect(await accesses()).toBe(0);
}, 30_000);

test("race.purge-while-granted: si se elimina antes, ni aceptar ni dar acceso dejan nada", async () => {
  const { taskId, share, accesses } = await shared();
  const guest = await newAccount(db as unknown as Parameters<typeof newAccount>[0]);
  const invited = await share(guest.email);
  if (invited.outcome !== "invited") throw new Error("se esperaba una invitación");
  const { invitationId } = invited;
  let late: Promise<PromiseSettledResult<unknown>[]> | undefined;
  await db.transaction(async (tx) => {
    await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
    late = Promise.allSettled([
      acceptInvitation(db, { actor: session(guest.id), invitationId }),
      share("guest_view@foco.test"),
    ]);
    await waitForBackend(db, "transactionid", 2);
    await tx.delete(tasks).where(eq(tasks.id, taskId));
  });
  for (const result of (await late)!) {
    expect(result.status === "rejected" && result.reason).toBeInstanceOf(NotFound);
  }
  expect(await accesses()).toBe(0);
}, 30_000);
