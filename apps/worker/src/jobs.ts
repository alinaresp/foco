// Los jobs del worker (TRD §7 y §11): `event.process`, uno por evento, que avisa y ejecuta reglas; `notification.email`, uno por
// aviso; y `pomodoro.complete`, que cierra una sesión de foco al llegar a cero.
import {
  completeFocus,
  confirmNotificationEmail,
  type createLogger,
  type Db,
  dueAutomations,
  errorDiagnostics,
  type Jobs,
  type NotificationEmail,
  notificationEmail,
  processEvent,
  releaseDueNotices,
  releaseNotificationEmail,
  reserveNotificationEmail,
  runAutomation,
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
  await jobs.onEventProcess(async ({ eventId }, { last }) => {
    if ((await processEvent(db, { eventId })) === "skipped") {
      log.warn({ eventId }, "event.process de un evento que ya no existe o no valida");
      return;
    }
    await releaseDueNotices(db, { eventId });
    // Las reglas a las que dispara, cada una en su transacción. Si una falla por
    // algo que no es suyo, se para: al repetirse el job sigue desde ella, y las siguientes no se
    // adelantan. Las que ya se ejecutaron no lo hacen otra vez. En el último intento, las demás se
    // ejecutan igual, y el job queda como fallido en el log.
    const failures: unknown[] = [];
    for (const automationId of await dueAutomations(db, { eventId })) {
      try {
        await runAutomation(db, { automationId, eventId });
      } catch (error) {
        // La cola solo dice que falló el job: aquí, cuál de sus reglas.
        log.error(
          { automationId, eventId, error: errorDiagnostics(error, { messages: false }) },
          "una automatización ha fallado",
        );
        if (!last) throw error;
        failures.push(error);
      }
    }
    if (failures.length > 0) throw failures[0];
  });
  // Si toca mandarlo, y qué dice, se decide ahora: entre el aviso y el envío pudo perderse el acceso.
  await jobs.onNotificationEmail(async ({ notificationId }) => {
    let next = await notificationEmail(db, { notificationId });
    // Si un intento anterior falló pudo salir igualmente: su sitio en el cupo no se devuelve aquí.
    let taken = false;
    while (next !== null) {
      const email: NotificationEmail = next;
      next = null;
      let due = false;
      const { to, kind, actorName, client, resource, columnName } = email;
      const url = linkTo(appUrl, email);
      await mailer.notification(
        { to, notificationId, about: kind, actorName, client, resource, columnName, url },
        // Con sitio en el cupo de quien lo provoca (notifications.email-flood); si no, se queda en la app.
        // Otra vez, con lo que haya entonces: mientras se preparaba pudo perder el acceso, leerlo o
        // cambiar lo que dice; si dice otra cosa, se prepara de nuevo.
        async () => {
          due = false;
          const place = await reserveNotificationEmail(db, { notificationId });
          if (place === "none") return false;
          taken ||= place === "new";
          const now = await notificationEmail(db, { notificationId });
          due = JSON.stringify(now) === JSON.stringify(email);
          if (due) return true;
          next = now;
          return false;
        },
      );
      if (due) await confirmNotificationEmail(db, { notificationId });
      else if (next === null && taken) await releaseNotificationEmail(db, { notificationId });
    }
  });
  await jobs.onFocusComplete((timer) => completeFocus(db, timer));
}
