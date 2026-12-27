// Los jobs del worker (TRD §7 y §11): `event.process`, uno por evento; `notification.email`, uno por
// aviso; y `pomodoro.complete`, que cierra una sesión de foco al llegar a cero.
import {
  completeFocus,
  confirmNotificationEmail,
  type createLogger,
  type Db,
  type Jobs,
  type NotificationEmail,
  notificationEmail,
  processEvent,
  releaseNotificationEmail,
  reserveNotificationEmail,
} from "@foco/core";
import type { Mailer } from "@foco/email";

export interface JobsDeps {
  db: Db;
  log: ReturnType<typeof createLogger>;
  appUrl: string;
  mailer: Pick<Mailer, "notification">;
}

/** Dónde se abre de qué trata: `/t/<clave>` o la página del proyecto (FLUJO, mapa de rutas). */
function linkTo(appUrl: string, { resource }: NotificationEmail): string {
  const path =
    resource.type === "task"
      ? `/t/${resource.key}`
      : `/w/${encodeURIComponent(resource.workspaceSlug)}/p/${encodeURIComponent(resource.slug)}`;
  return new URL(path, appUrl).href;
}

export async function handleJobs(jobs: Jobs, deps: JobsDeps): Promise<void> {
  const { db, log, appUrl, mailer } = deps;
  // Crea los avisos que le tocan (TRD §7, punto 4).
  await jobs.onEventProcess(async ({ eventId }) => {
    if ((await processEvent(db, { eventId })) === "skipped") {
      log.warn({ eventId }, "event.process de un evento que ya no existe o no valida");
    }
  });
  // Si toca mandarlo, y qué dice, se decide ahora: entre el aviso y el envío pudo perderse el acceso.
  await jobs.onNotificationEmail(async ({ notificationId }) => {
    let next = await notificationEmail(db, { notificationId });
    // Puede ser un reintento: el intento anterior dejó su sitio cogido.
    if (next === null) await releaseNotificationEmail(db, { notificationId });
    while (next !== null) {
      const email: NotificationEmail = next;
      next = null;
      let due = false;
      const { to, kind, actorName, resource, columnName } = email;
      const url = linkTo(appUrl, email);
      await mailer.notification(
        { to, notificationId, about: kind, actorName, resource, columnName, url },
        // Con sitio en el cupo de quien lo provoca (notifications.email-flood); si no, se queda en la app.
        // Otra vez, con lo que haya entonces: mientras se preparaba pudo perder el acceso, leerlo o
        // cambiar lo que dice; si dice otra cosa, se prepara de nuevo.
        async () => {
          due = false;
          if (!(await reserveNotificationEmail(db, { notificationId }))) return false;
          const now = await notificationEmail(db, { notificationId });
          due = JSON.stringify(now) === JSON.stringify(email);
          if (due) return true;
          next = now;
          return false;
        },
      );
      if (due) await confirmNotificationEmail(db, { notificationId });
      else if (next === null) await releaseNotificationEmail(db, { notificationId });
    }
  });
  await jobs.onFocusComplete((timer) => completeFocus(db, timer));
}
