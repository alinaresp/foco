// events.process: el manejador del job `event.process` (TRD §7, punto 4), que el consumidor del
// outbox encola una vez por evento. Relee el evento confirmado, valida su payload y crea los avisos que
// le tocan (PRD §11), cada uno con su evento, que lleva el contador en vivo a su cuenta. Las
// automatizaciones las ejecuta después el worker, cada una en su transacción (`automations.run`). Un evento que ya no existe (o no valida) se devuelve
// como `skipped` para que el job termine sin reintentos inútiles.
import { eq } from "drizzle-orm";
import { lockWorkspaceForWrite } from "../../auth/resolve";
import { events } from "../../db/schema/events";
import { notifications } from "../../db/schema/notifications";
import { NotFound } from "../../errors";
import { parseStored, storedColumns } from "../../events/outbox";
import { noticesOf, notifies } from "../../notifications/recipients";
import { NothingChanged, writeUseCase } from "../define";

export type ProcessOutcome = "processed" | "skipped";

export const processEvent = writeUseCase(
  "events.process",
  async (
    { tx, emitAll },
    input: { eventId: string; now?: Temporal.Instant },
  ): Promise<ProcessOutcome> => {
    const [row] = await tx.select(storedColumns).from(events).where(eq(events.id, input.eventId));
    const event = row === undefined ? "ya no existe" : parseStored(row);
    if (typeof event === "string") throw new NothingChanged("skipped" as const);
    const { workspaceId } = event;
    if (workspaceId === null || !notifies(event)) throw new NothingChanged("processed" as const);

    // Antes que la tarea, como quien borra el workspace: al revés se esperarían en círculo. Y sin más
    // fuerza: crear una subtarea tiene bloqueado al padre cuando escribe en el workspace. Si a la vez se
    // le quita el acceso a alguien, puede quedarle un aviso que no verá: ni sale en su lista ni se manda.
    await lockWorkspaceForWrite(tx, workspaceId, "accept").catch((error: unknown) => {
      throw error instanceof NotFound ? new NothingChanged("skipped" as const) : error;
    });
    const notices = await noticesOf(tx, event, input.now);
    if (notices === null || notices.to.length === 0) {
      throw new NothingChanged("processed" as const);
    }
    const { to, ...resource } = notices;
    const created = await tx
      .insert(notifications)
      .values(to.map((one) => ({ workspaceId, eventId: event.id, ...resource, ...one })))
      // El job se repitió: ya se avisó.
      .onConflictDoNothing()
      .returning({ notificationId: notifications.id, userId: notifications.userId });
    if (created.length === 0) throw new NothingChanged("processed" as const);
    await emitAll(
      created.map((payload) => ({
        type: "notification.created" as const,
        workspaceId,
        actor: { userId: null, client: "system" as const },
        payload,
      })),
    );
    return "processed";
  },
);
