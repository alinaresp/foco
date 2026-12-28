"use client";

// Texto de cada razón por la que no se guarda una regla.
import { useTranslations } from "next-intl";
import { useCallback } from "react";

const KNOWN = [
  "gone",
  "name_invalid",
  "automation_invalid",
  "field_value_invalid",
  "automations_limit",
  "automation_creator_without_access",
  "project_archived",
] as const;

export function useAutomationProblem(): (reason: string) => string {
  const t = useTranslations("automations.problem");
  return useCallback((reason) => t(KNOWN.find((name) => name === reason) ?? "failed"), [t]);
}
