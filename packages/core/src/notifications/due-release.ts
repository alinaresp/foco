// Un vencimiento del que al final no se avisó: se había apuntado al encolarlo (`notifications.remind`), y al
// procesarlo la tarea estaba terminada, vencía otro día o ya no era suya. Se borra el apunte, para avisar si
// vuelve a tocar. No es un cambio de dominio, así que no lleva evento.
import { and, eq, inArray, sql } from "drizzle-orm";
import { taskReaders } from "../comments/mentions";
import type { Db } from "../db/client";
import { events } from "../db/schema/events";
import { dueNotices, notifications } from "../db/schema/notifications";
import { NotFound } from "../errors";
import { parseStored, storedColumns } from "../events/outbox";
import { withTransaction } from "../usecases/define";
import { resolveTask } from "../work/tasks";

/** Tras `events.process`. */
export function releaseDueNotices(db: Db, input: { eventId: string }): Promise<void> {
  return withTransaction(db, async (tx) => {
    const [row] = await tx.select(storedColumns).from(events).where(eq(events.id, input.eventId));
    const event = row === undefined ? null : parseStored(row);
    if (event === null || typeof event === "string") return;
    if (event.type !== "task.due_soon" || event.taskId === null) return;
    const { dueDate, dueTime, userIds } = event.payload;
    const task = await resolveTask(tx, event.taskId).catch((error: unknown) => {
      if (error instanceof NotFound) return null;
      throw error;
    });
    if (task === null) return;
    const told = await tx
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(eq(notifications.eventId, event.id));
    // A quien no puede leerla no se le avisó por eso: si se borrara, se intentaría cada minuto.
    const readers = new Set((await taskReaders(tx, task)).map(({ userId }) => userId));
    const missed = userIds.filter(
      (userId) => readers.has(userId) && !told.some((one) => one.userId === userId),
    );
    if (missed.length === 0) return;
    await tx
      .delete(dueNotices)
      .where(
        and(
          eq(dueNotices.taskId, task.taskId),
          inArray(dueNotices.userId, missed),
          eq(dueNotices.dueDate, dueDate),
          sql`${dueNotices.dueTime} IS NOT DISTINCT FROM ${dueTime}::time`,
        ),
      );
  });
}
