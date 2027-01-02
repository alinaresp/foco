// Poner un tag del workspace en una tarea que quien llama ya tiene bloqueada, o acaba de crear. Uno de
// otro workspace no existe; poner uno que ya tiene no cambia nada.
import { and, eq } from "drizzle-orm";
import type { Actor } from "../auth/can";
import { tags, taskTags } from "../db/schema/work";
import { NotFound } from "../errors";
import { eventActor } from "../events/actor";
import { uuidOrNull } from "../schemas/id";
import { NothingChanged, type WriteContext } from "../usecases/define";
import { tagVisibleTo } from "./tag-visibility";
import type { ResolvedTask } from "./tasks";

export async function putTag(
  { tx, emit }: Pick<WriteContext, "tx" | "emit">,
  actor: Actor,
  task: ResolvedTask,
  raw: string,
): Promise<void> {
  const tagId = uuidOrNull(raw);
  if (tagId === null) throw new NotFound("tag");
  // `FOR KEY SHARE`: el tag no se borra hasta que esto confirme.
  const [tag] = await tx
    .select({ id: tags.id, name: tags.name, workspaceId: tags.workspaceId })
    .from(tags)
    .where(and(eq(tags.id, tagId), eq(tags.workspaceId, task.workspaceId)))
    .for("key share");
  if (tag === undefined || !(await tagVisibleTo(tx, actor, tag))) throw new NotFound("tag");
  await attachTag({ tx, emit }, actor, task, tag);
}

/** Uno del workspace que ya se sabe que existe y que puede ponerlo: lo encontró o lo acaba de crear. */
export async function attachTag(
  { tx, emit }: Pick<WriteContext, "tx" | "emit">,
  actor: Actor,
  task: ResolvedTask,
  tag: { id: string; name: string },
): Promise<void> {
  const inserted = await tx
    .insert(taskTags)
    .values({ taskId: task.taskId, tagId: tag.id, workspaceId: task.workspaceId })
    .onConflictDoNothing()
    .returning({ tagId: taskTags.tagId });
  if (inserted.length === 0) throw new NothingChanged(undefined);
  await emit({
    type: "task.tag_added",
    workspaceId: task.workspaceId,
    projectId: task.projectId,
    boardId: task.boardId,
    taskId: task.taskId,
    actor: eventActor(actor),
    payload: { title: task.title, tagId: tag.id, name: tag.name },
  });
}
