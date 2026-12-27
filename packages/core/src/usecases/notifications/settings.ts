// Qué avisos quiere la cuenta también por email (PRD §11, FLUJO §19); lo que no ha tocado, como viene.
import type { Actor } from "../../auth/can";
import { Forbidden } from "../../errors";
import { emailPreferences } from "../../notifications/preferences";
import type { EmailPreferences } from "../../notifications/values";
import { readUseCase } from "../define";

export const notificationSettings = readUseCase(
  "notifications.settings",
  async (tx, input: { actor: Actor }): Promise<EmailPreferences> => {
    const { actor } = input;
    if (actor.via !== "session") throw new Forbidden("account", "notifications.read");
    return emailPreferences(tx, actor.userId);
  },
);
