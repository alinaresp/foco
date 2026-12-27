// En qué workspace se busca y qué acciones hay en él. Sin `"use client"`: también lo usa la página.
import type { WorkspaceStructure } from "@foco/core";
import type { WorkspaceOption } from "../shell/workspace-switcher";
import type { SearchScope } from "./search-menu";

export function searchScope(
  structure: WorkspaceStructure,
  workspaces: readonly WorkspaceOption[],
): SearchScope {
  const guest = structure.role === "guest";
  return {
    workspaceId: structure.workspaceId,
    workspaceKey: structure.key,
    slug: structure.slug,
    guest,
    // También desde un workspace propio, si en otro es guest.
    shared: guest || workspaces.some(({ role }) => role === "guest"),
  };
}
