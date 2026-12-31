"use client";

// Texto de cada razón por la que no se guarda un cambio de la tarea o de los campos de un proyecto. Una razón que no se conoce es
// el fallo genérico.
import { useTranslations } from "next-intl";
import { useCallback } from "react";

const KNOWN = [
  "gone",
  "description_changed",
  "comment_changed",
  "project_archived",
  "task_trashed",
  "start_after_due",
  "too_many",
  "too_many_checklists",
  "too_many_items",
  "checklist_grew",
  "tag_exists",
  "tag_renamed",
  "tag_spread",
  "parent_trashed",
  "too_many_replies",
  "too_many_attachments",
  "attachment_gone",
  "attachment_too_large",
  "attachment_empty",
  "attachment_name_invalid",
  "attachments_quota",
  "field_gone",
  "field_exists",
  "field_renamed",
  "fields_limit",
  "options_required",
  "option_exists",
  "options_limit",
  "dependency_exists",
  "dependency_cycle",
  "dependencies_limit",
  "recurrence_changed",
  "recurrence_never",
  "task_changed",
] as const;

/** `invalid`: el texto del formulario para un dato que no vale (`*_invalid`). */
export function useProblemText(): (reason: string, invalid?: string) => string {
  const t = useTranslations("task.problem");
  return useCallback(
    (reason, invalid) => {
      const known = KNOWN.find((name) => name === reason);
      if (known !== undefined) return t(known);
      return invalid !== undefined && reason.endsWith("_invalid") ? invalid : t("failed");
    },
    [t],
  );
}
