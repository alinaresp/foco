// notifications.email-flood: el cupo cuenta lo que se manda y no los avisos que queden. Con Postgres de
// verdad: dos envíos a la vez necesitan dos conexiones.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { count, eq, sql } from "drizzle-orm";
import type { TestDb } from "../../test/db";
import { createWorld, type World, type WorldPerson } from "../../test/fixtures/world";
import { session } from "../../test/invitations";
import { notify } from "../../test/notifications";
import { createPgTestDb } from "../../test/pg";
import { member } from "../db/schema/auth";
import { notificationEmails, notifications } from "../db/schema/notifications";
import { createComment } from "../usecases/comments/create";
import { createTask } from "../usecases/tasks/create";
import { setAssignees } from "../usecases/tasks/set-assignees";
import { deleteComment } from "../usecases/comments/delete";
import {
  confirmNotificationEmail,
  purgeNotificationEmails,
  reserveNotificationEmail,
} from "./email-quota";
import { EMAILS_PER_ACTOR_HOUR } from "./values";

let pg: Awaited<ReturnType<typeof createPgTestDb>>;
let db: TestDb;
let world: World;
beforeAll(async () => {
  pg = await createPgTestDb();
  db = pg as unknown as TestDb;
  world = await createWorld(db);
});
afterAll(() => pg.close());

const place = (notificationId: string) => reserveNotificationEmail(db, { notificationId });
const reserve = async (notificationId: string) => (await place(notificationId)) !== "none";

/** Una mención de esa persona a otra, y su aviso. */
async function mention(from: WorldPerson, to: WorldPerson) {
  const taskId = world.work.tasks.portada.id;
  const actor = session(world.people[from]);
  const { commentId } = await createComment(db, { actor, taskId, bodyMd: `Hola, @${to}` });
  const notificationId = (await notify(db, "comment.created")).get(world.people[to])!;
  return { notificationId, erase: () => deleteComment(db, { actor, taskId, commentId }) };
}

test("notifications.email-flood: como mucho unos cuantos por hora, se borre lo que se borre", async () => {
  // Mandado y borrado: ya no hay aviso, pero el email salió.
  for (let n = 2; n < EMAILS_PER_ACTOR_HOUR; n += 1) {
    const { notificationId, erase } = await mention("owner", "member");
    expect(await reserve(notificationId)).toBe(true);
    await erase();
    // Sin aviso no hay nada que mandar.
    expect(await reserve(notificationId)).toBe(false);
  }
  expect(await db.select().from(notifications)).toEqual([]);

  // Quedan dos sitios para cuatro envíos a la vez.
  const last = [];
  for (let n = 0; n < 4; n += 1) last.push((await mention("owner", "member")).notificationId);
  const got = await Promise.all(last.map(reserve));
  expect(got.filter(Boolean)).toHaveLength(2);
  // Repetir el envío decide lo mismo, y no gasta otro sitio.
  expect(await Promise.all(last.map(reserve))).toEqual(got);
  const [kept] = await db.select({ n: count() }).from(notificationEmails);
  expect(kept!.n).toBe(EMAILS_PER_ACTOR_HOUR);
  // Los avisos siguen en la app.
  expect(await db.select().from(notifications)).toHaveLength(4);

  // Ni a otra persona ni de otra persona.
  expect(await reserve((await mention("owner", "admin")).notificationId)).toBe(true);
  expect(await reserve((await mention("admin", "member")).notificationId)).toBe(true);

  // Pasada la hora desde que se mandaron, otra vez; y lo viejo se retira.
  await db
    .update(notificationEmails)
    .set({ reservedAt: sql`now() - interval '61 minutes'` })
    .where(eq(notificationEmails.actorId, world.people.owner));
  expect(await reserve(last[got.indexOf(false)]!)).toBe(true);
  expect(
    await db
      .select({ id: notificationEmails.notificationId })
      .from(notificationEmails)
      .where(eq(notificationEmails.userId, world.people.member)),
  ).toHaveLength(2);
}, 60_000);

test("notifications.email-flood: la limpieza no se lleva el sitio de un reintento en marcha", async () => {
  const { notificationId } = await mention("admin", "owner");
  const row = eq(notificationEmails.notificationId, notificationId);
  const age = () =>
    db
      .update(notificationEmails)
      .set({ reservedAt: sql`now() - interval '61 minutes'` })
      .where(row);
  const kept = async () => (await db.select().from(notificationEmails).where(row)).length;
  expect(await place(notificationId)).toBe("new");
  await age();
  // El reintento lo renueva justo antes de llamar al proveedor.
  expect(await place(notificationId)).toBe("kept");
  await purgeNotificationEmails(db);
  expect(await kept()).toBe(1);
  // Ya mandado, su hora no se renueva por repetirlo.
  await confirmNotificationEmail(db, { notificationId });
  await age();
  expect(await reserve(notificationId)).toBe(true);
  await purgeNotificationEmails(db);
  expect(await kept()).toBe(0);
});

test("notifications.email-flood: si la limpieza se lo lleva a la vez, el reintento toma otro sitio", async () => {
  const { notificationId } = await mention("admin", "owner");
  const row = eq(notificationEmails.notificationId, notificationId);
  await reserve(notificationId);
  let retry: Promise<boolean> | undefined;
  await db.transaction(async (tx) => {
    await tx.delete(notificationEmails).where(row);
    retry = reserve(notificationId);
    // Hasta que el reintento espera por la fila borrada y aún sin confirmar.
    await expect
      .poll(async () => {
        const found = await db.execute(
          sql`SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        return (found.rows[0] as { n: number }).n;
      })
      .toBe(1);
  });
  expect(await retry).toBe(true);
  expect(await db.select().from(notificationEmails).where(row)).toHaveLength(1);
});

test("notifications.email-flood: lo que manda el sistema también tiene cupo, uno por workspace", async () => {
  const actor = { via: "system" } as const;
  const userId = world.people.guestEdit;
  // Como la siguiente de una tarea que se repite.
  const assigned = async ({
    boardId,
    columns,
  }: {
    boardId: string;
    columns: { active: string };
  }) => {
    const { taskId } = await createTask(db, {
      actor,
      boardId,
      columnId: columns.active,
      title: "Repetida",
    });
    await setAssignees(db, { actor, taskId, userIds: [userId] });
    return reserve((await notify(db, "task.assignees_changed")).get(userId)!);
  };
  const { tablero, ajeno } = world.work.boards;
  const got = [];
  for (let n = 0; n < EMAILS_PER_ACTOR_HOUR + 2; n += 1) got.push(await assigned(tablero));
  expect(got.filter(Boolean)).toHaveLength(EMAILS_PER_ACTOR_HOUR);
  expect(got.slice(-2)).toEqual([false, false]);
  // Lo de otro workspace sigue llegando.
  await db.insert(member).values({ organizationId: world.workspaces.otr, userId, role: "member" });
  expect(await assigned(ajeno)).toBe(true);
});
