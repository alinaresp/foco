// El cupo de emails de aviso que una persona provoca a otra (notifications.email-flood, TRD D114). Se cuenta
// lo que se manda, y no los avisos: borrar el comentario se lleva el suyo. No es un cambio de dominio, así
// que no lleva evento.
import { and, count, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { events } from "../db/schema/events";
import { notificationEmails, notifications } from "../db/schema/notifications";
import { withTransaction } from "../usecases/define";
import { EMAILS_PER_ACTOR_HOUR } from "./values";

/** Le guarda sitio a ese email (`new`); `none` si no lo hay o el aviso ya no existe. Uno que ya lo tiene lo
 * conserva (`kept`), y se renueva si aún no ha salido: repetir el envío no gasta otro, y la limpieza no se lo
 * lleva a mitad. */
export function reserveNotificationEmail(
  db: Db,
  input: { notificationId: string },
): Promise<"new" | "kept" | "none"> {
  const { notificationId } = input;
  return withTransaction(db, async (tx) => {
    const [row] = await tx
      .select({
        userId: notifications.userId,
        actorId: events.actorId,
        workspaceId: events.workspaceId,
      })
      .from(notifications)
      .innerJoin(events, eq(events.id, notifications.eventId))
      .where(eq(notifications.id, notificationId));
    if (row === undefined) return "none";
    const { userId } = row;
    // Lo del sistema (repetir una tarea, un vencimiento) lo preparó alguien del workspace: comparten cupo.
    const actorId = row.actorId ?? row.workspaceId;
    if (actorId === null) return "kept";
    // De uno en uno por pareja: dos envíos a la vez no se quedan con el último sitio.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`notification-email ${userId} ${actorId}`}, 0))`,
    );
    const pair = and(
      eq(notificationEmails.userId, userId),
      eq(notificationEmails.actorId, actorId),
    );
    const [kept] = await tx
      .select({ id: notificationEmails.notificationId })
      .from(notificationEmails)
      .where(eq(notificationEmails.notificationId, notificationId))
      // Bloqueada: la limpieza no puede llevársela entre mirarla y renovarla.
      .for("update");
    if (kept !== undefined) {
      await tx
        .update(notificationEmails)
        .set({ reservedAt: sql`statement_timestamp()` })
        .where(
          and(
            eq(notificationEmails.notificationId, notificationId),
            isNull(notificationEmails.sentAt),
          ),
        );
      return "kept";
    }
    // Los viejos ya no cuentan: así la tabla no crece sin fin.
    await tx
      .delete(notificationEmails)
      .where(
        and(
          pair,
          sql`${notificationEmails.reservedAt} < statement_timestamp() - interval '1 hour'`,
        ),
      );
    const [used] = await tx.select({ emails: count() }).from(notificationEmails).where(pair);
    if (used!.emails >= EMAILS_PER_ACTOR_HOUR) return "none";
    await tx
      .insert(notificationEmails)
      .values({ notificationId, userId, actorId, reservedAt: sql`statement_timestamp()` });
    return "new";
  });
}

/** Ya salió: su hora empieza a contar ahora, no en el primer intento. */
export async function confirmNotificationEmail(
  db: Db,
  input: { notificationId: string },
): Promise<void> {
  await db
    .update(notificationEmails)
    .set({ reservedAt: sql`statement_timestamp()`, sentAt: sql`statement_timestamp()` })
    .where(eq(notificationEmails.notificationId, input.notificationId));
}

/** Al final no se manda (lo leyó, perdió el acceso): su sitio queda libre. Solo para uno tomado en este
 * mismo intento: el de otro que falló pudo salir sin que se supiera, y se queda su hora. */
export async function releaseNotificationEmail(
  db: Db,
  input: { notificationId: string },
): Promise<void> {
  await db
    .delete(notificationEmails)
    .where(
      and(
        eq(notificationEmails.notificationId, input.notificationId),
        isNull(notificationEmails.sentAt),
      ),
    );
}

/** Los que ya no cuentan para ningún cupo; lo pide el worker en su limpieza de cada hora. */
export async function purgeNotificationEmails(db: Db): Promise<void> {
  await db
    .delete(notificationEmails)
    .where(sql`${notificationEmails.reservedAt} < statement_timestamp() - interval '1 hour'`);
}
