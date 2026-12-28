// Avisos de prueba: procesa lo que quede por procesar, como haría el worker.
import { eq, sql } from "drizzle-orm";
import { user } from "../src/db/schema/auth";
import { events } from "../src/db/schema/events";
import { notifications } from "../src/db/schema/notifications";
import { releaseDueNotices } from "../src/notifications/due-release";
import { processEvent } from "../src/usecases/events/process";
import { createComment } from "../src/usecases/comments/create";
import type { TestDb } from "./db";
import type { World, WorldPerson } from "./fixtures/world";
import { session } from "./invitations";

/** Crea los avisos del último evento de ese tipo; los de cada cuenta, por su id. */
export async function notify(
  db: TestDb,
  type: string,
  now?: Temporal.Instant,
): Promise<Map<string, string>> {
  const [event] = await db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.type, type))
    .orderBy(sql`${events.seq} DESC`)
    .limit(1);
  await processEvent(db, { eventId: event!.id, ...(now && { now }) });
  await releaseDueNotices(db, { eventId: event!.id });
  const rows = await db
    .select({ id: notifications.id, userId: notifications.userId })
    .from(notifications)
    .where(eq(notifications.eventId, event!.id));
  return new Map(rows.map(({ id, userId }) => [userId, id]));
}

/** El aviso de una mención a esa persona en «Portada», escrita por el owner. */
export async function mentioned(db: TestDb, world: World, who: WorldPerson): Promise<string> {
  const [row] = await db
    .select({ handle: user.handle })
    .from(user)
    .where(eq(user.id, world.people[who]));
  await createComment(db, {
    actor: session(world.people.owner),
    taskId: world.work.tasks.portada.id,
    bodyMd: `Secreto para @${row!.handle}`,
  });
  return (await notify(db, "comment.created")).get(world.people[who])!;
}
