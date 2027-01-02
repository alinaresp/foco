// Crear un tag del workspace (PRD §7.1, DP-02): owner, admin y member (`structure.create`).
import type { Actor } from "../../auth/can";
import { newTag } from "../../work/tags";
import { writeUseCase } from "../define";

export const createTag = writeUseCase(
  "tags.create",
  async (
    ctx,
    input: { actor: Actor; workspaceId: string; name: string },
  ): Promise<{ tagId: string }> => {
    const { id } = await newTag(ctx, input.actor, input.workspaceId, input.name);
    return { tagId: id };
  },
);
