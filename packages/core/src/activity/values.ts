// Lo que cuenta la bitácora: los tipos del catálogo que salen en ella, y los que uno solo separa en
// varios para decirlo mejor. Sin dependencias del servidor: también lo usa la web.
import type { EventType } from "../events/catalog";

export const ACTIVITY_PER_PAGE = 50;

export type ActivityKind =
  | Exclude<
      EventType,
      | `pomodoro.${string}`
      | `notification.${string}`
      | "workspace.deleted"
      | "automation.ran"
      | "automation.notified"
      | "automation.due"
      | "task.watching_changed"
      | "task.due_soon"
    >
  | "task.assigned"
  | "task.unassigned"
  | "task.watched"
  | "task.unwatched"
  | "checklist.item_checked"
  | "checklist.item_unchecked"
  | "member.left";

export type ActivityField = "title" | "description" | "priority" | "start" | "due" | "estimate";
