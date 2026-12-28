// Avisos de la cuenta (PRD §11, FLUJO §19) y cuáles quiere por email: siempre los de quien llama. Un
// token los lee y los marca de uno en uno; el contador, marcarlos todos y los emails, solo con sesión.
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationSettings,
  unreadNotifications,
  updateNotificationSettings,
} from "@foco/core";
import { emailPreferencesChange } from "@foco/core/notification-forms";
import { z } from "zod";
import { readProcedure, router, sessionProcedure, writeProcedure } from "../trpc";
import { given, id } from "./inputs";

export const notificationsRouter = router({
  list: readProcedure
    .input(
      z.strictObject({
        cursor: id.nullish(),
        // Lo añade el cliente de tRPC a toda lista por páginas; aquí solo se avanza.
        direction: z.literal("forward").optional(),
      }),
    )
    .query(({ ctx, input }) =>
      listNotifications(ctx.services.db, { actor: ctx.actor, before: input.cursor ?? null }),
    ),
  unread: sessionProcedure.query(({ ctx }) =>
    unreadNotifications(ctx.services.db, { actor: ctx.actor }),
  ),
  markRead: writeProcedure
    .input(z.strictObject({ notificationId: id }))
    .mutation(({ ctx, input }) =>
      markNotificationRead(ctx.services.db, { actor: ctx.actor, ...input }),
    ),
  markAllRead: sessionProcedure
    .input(z.strictObject({ upTo: id }))
    .mutation(({ ctx, input }) =>
      markAllNotificationsRead(ctx.services.db, { actor: ctx.actor, ...input }),
    ),
  settings: sessionProcedure.query(({ ctx }) =>
    notificationSettings(ctx.services.db, { actor: ctx.actor }),
  ),
  updateSettings: sessionProcedure
    .input(emailPreferencesChange)
    .mutation(({ ctx, input }) =>
      updateNotificationSettings(ctx.services.db, { actor: ctx.actor, changes: given(input) }),
    ),
});
