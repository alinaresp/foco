// En cuántas tareas está un tag, para decirlo antes de borrarlo: quien puede borrarlo. Cuenta también las
// que quien mira no tendría a la vista (papelera, proyectos archivados), porque también lo pierden.
import { eq } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { taskTags } from "../../db/schema/work";
import { tagToManage } from "../../work/tags";
import { readUseCase } from "../define";

export const tagUsage = readUseCase(
  "tags.usage",
  async (tx, input: { actor: Actor; tagId: string }): Promise<{ tasks: number }> => {
    const tag = await tagToManage(tx, input.actor, input.tagId, "structure.manage");
    return { tasks: await tx.$count(taskTags, eq(taskTags.tagId, tag.id)) };
  },
);
