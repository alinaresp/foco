import type { UseCaseExample } from "../../../test/events";
import { tags } from "../../db/schema/work";
import type { deleteTag } from "./delete";

export const example: UseCaseExample<Parameters<typeof deleteTag>[1]> = {
  input: async (world, db) => {
    const name = "sobrante";
    const [tag] = await db
      .insert(tags)
      .values({ workspaceId: world.workspaces.foc, name })
      .returning({ id: tags.id });
    return {
      actor: {
        via: "session",
        userId: world.people.admin,
        activeWorkspaceId: world.workspaces.foc,
      },
      tagId: tag!.id,
      name,
      tasks: 0,
    };
  },
  emits: ["tag.deleted"],
};
