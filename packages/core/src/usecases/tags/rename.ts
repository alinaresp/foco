// Renombrar un tag: owner, admin y member (`structure.create`) del workspace del tag.
import { eq } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { tags } from "../../db/schema/work";
import { Invalid } from "../../errors";
import { eventActor } from "../../events/actor";
import { tagName } from "../../schemas/structure";
import { manageTag, withUniqueTagName } from "../../work/tags";
import { writeUseCase } from "../define";

export const renameTag = writeUseCase(
  "tags.rename",
  async ({ tx, emit }, input: { actor: Actor; tagId: string; name: string }) => {
    const tag = await manageTag(tx, input.actor, input.tagId, "structure.create", "no key update");
    const name = tagName.safeParse(input.name);
    if (!name.success) throw new Invalid("name_invalid", ["name"]);
    await withUniqueTagName(tx, tag.workspaceId, (savepoint) =>
      savepoint.update(tags).set({ name: name.data }).where(eq(tags.id, tag.id)),
    );
    await emit({
      type: "tag.renamed",
      workspaceId: tag.workspaceId,
      actor: eventActor(input.actor),
      payload: { tagId: tag.id, name: name.data },
    });
    return { name: name.data };
  },
);
