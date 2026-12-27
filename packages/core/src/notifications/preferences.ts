// Qué tipos de aviso quiere una cuenta por email: lo que eligió y, en lo demás, `EMAIL_BY_DEFAULT`.
import { eq } from "drizzle-orm";
import type { Tx } from "../db/client";
import { notificationPrefs } from "../db/schema/notifications";
import { EMAIL_BY_DEFAULT, type EmailPreferences } from "./values";

export async function emailPreferences(tx: Tx, userId: string): Promise<EmailPreferences> {
  const chosen = await tx
    .select({ kind: notificationPrefs.kind, email: notificationPrefs.email })
    .from(notificationPrefs)
    .where(eq(notificationPrefs.userId, userId));
  const settings = { ...EMAIL_BY_DEFAULT };
  for (const { kind, email } of chosen) settings[kind] = email;
  return settings;
}
