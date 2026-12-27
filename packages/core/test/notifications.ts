// Avisos de prueba: procesa lo que quede por procesar, como haría el worker.
import { eq, sql } from "drizzle-orm";
import { events } from "../src/db/schema/events";
import { notifications } from "../src/db/schema/notifications";
import { processEvent } from "../src/usecases/events/process";
import type { TestDb } from "./db";

/** Crea los avisos del último evento de ese tipo; los de cada cuenta, por su id. */
export async function notify(db: TestDb, type: string): Promise<Map<string, string>> {
  const [event] = await db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.type, type))
    .orderBy(sql`${events.seq} DESC`)
    .limit(1);
  await processEvent(db, { eventId: event!.id });
  const rows = await db
    .select({ id: notifications.id, userId: notifications.userId })
    .from(notifications)
    .where(eq(notifications.eventId, event!.id));
  return new Map(rows.map(({ id, userId }) => [userId, id]));
}
