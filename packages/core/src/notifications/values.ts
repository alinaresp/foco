// De qué se avisa (PRD §11) y qué llega además por email mientras la cuenta no diga otra cosa (TRD §5).
import { z } from "zod";

export const NOTIFICATION_KINDS = [
  /** Te mencionan en un comentario. */
  "mention",
  "assignment",
  /** Responden en un hilo en el que escribiste. */
  "reply",
  /** Comentan en una tarea que observas. */
  "comment",
  /** Una tarea que observas cambia de columna. */
  "task_moved",
  /** Una tarea que tienes asignada vence al día siguiente. */
  "due_soon",
  /** Te comparten un proyecto o una tarea. */
  "shared",
  /** Lo pide una automatización de su proyecto. */
  "automation",
  /** Una automatización se paró porque quien la creó perdió el permiso: a quien las gestiona. */
  "automation_paused",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Los que tratan de un proyecto y no de una tarea. */
export const PROJECT_KINDS = [
  "shared",
  "automation_paused",
] as const satisfies readonly NotificationKind[];

/** Los que tratan de un comentario. */
export const COMMENT_KINDS = [
  "mention",
  "reply",
  "comment",
] as const satisfies readonly NotificationKind[];

/** Avisos por página de la lista. */
export const NOTIFICATIONS_PER_PAGE = 30;
/** Hasta dónde se cuentan los que están sin leer. */
export const MAX_UNREAD = 100;

/** Qué tipos llegan también por email. */
export type EmailPreferences = Record<NotificationKind, boolean>;

/** Emails que una persona puede provocarle a otra en una hora; los avisos de la app no tienen tope
 * (notifications.email-flood). */
export const EMAILS_PER_ACTOR_HOUR = 40;

/** Un cambio de preferencias: los tipos que llegan; ninguno más, y nunca de quién son. */
export const emailPreferencesChange = z.strictObject({
  mention: z.boolean().optional(),
  assignment: z.boolean().optional(),
  reply: z.boolean().optional(),
  comment: z.boolean().optional(),
  task_moved: z.boolean().optional(),
  due_soon: z.boolean().optional(),
  shared: z.boolean().optional(),
  automation: z.boolean().optional(),
  automation_paused: z.boolean().optional(),
} satisfies Record<NotificationKind, z.ZodType>);
export type EmailPreferencesChange = z.infer<typeof emailPreferencesChange>;

export const EMAIL_BY_DEFAULT: EmailPreferences = {
  mention: true,
  assignment: true,
  reply: false,
  comment: false,
  task_moved: false,
  due_soon: false,
  shared: false,
  automation: false,
  automation_paused: false,
};
