// De qué se avisa (PRD §11) y qué llega además por email mientras la cuenta no diga otra cosa (TRD §5).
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
  /** Te comparten un proyecto o una tarea. */
  "shared",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Los que tratan de un comentario. */
export const COMMENT_KINDS = [
  "mention",
  "reply",
  "comment",
] as const satisfies readonly NotificationKind[];

export const EMAIL_BY_DEFAULT: Record<NotificationKind, boolean> = {
  mention: true,
  assignment: true,
  reply: false,
  comment: false,
  task_moved: false,
  shared: false,
};
