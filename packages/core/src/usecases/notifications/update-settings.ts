// Cambiar qué avisos llegan por email: solo los tipos que vienen, y siempre los de quien llama.
import { sql } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { notificationPrefs } from "../../db/schema/notifications";
import { Forbidden, Invalid } from "../../errors";
import { eventActor } from "../../events/actor";
import { emailPreferences } from "../../notifications/preferences";
import {
  type EmailPreferences,
  type EmailPreferencesChange,
  emailPreferencesChange,
  NOTIFICATION_KINDS,
} from "../../notifications/values";
import { NothingChanged, writeUseCase } from "../define";

export const updateNotificationSettings = writeUseCase(
  "notifications.updateSettings",
  async (
    { tx, emit },
    input: { actor: Actor; changes: EmailPreferencesChange },
  ): Promise<EmailPreferences> => {
    const { actor } = input;
    if (actor.via !== "session") throw new Forbidden("account", "notifications.write");
    const parsed = emailPreferencesChange.safeParse(input.changes);
    if (!parsed.success) {
      throw new Invalid(
        "settings_invalid",
        parsed.error.issues.map((issue) => String(issue.path[0] ?? "")),
      );
    }
    const { userId } = actor;
    const before = await emailPreferences(tx, userId);
    const settings = { ...before };
    // Siempre en el mismo orden: dos cambios a la vez no se bloquean el uno al otro.
    const changed = NOTIFICATION_KINDS.filter((kind) => {
      const email = parsed.data[kind];
      if (email === undefined || email === before[kind]) return false;
      settings[kind] = email;
      return true;
    });
    if (changed.length === 0) throw new NothingChanged(before);
    await tx
      .insert(notificationPrefs)
      .values(changed.map((kind) => ({ userId, kind, email: settings[kind] })))
      .onConflictDoUpdate({
        target: [notificationPrefs.userId, notificationPrefs.kind],
        set: { email: sql`excluded.email` },
      });
    await emit({
      type: "notification.settings_changed",
      workspaceId: null,
      actor: eventActor(actor),
      payload: {
        userId,
        changes: Object.fromEntries(changed.map((kind) => [kind, settings[kind]])),
      },
    });
    return settings;
  },
);
