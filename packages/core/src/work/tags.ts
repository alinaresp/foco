// Los tags de un workspace: quién puede cambiarlos y la escritura con su nombre único.
import { eq, sql } from "drizzle-orm";
import { type Actor, authorize, can } from "../auth/can";
import { lockWorkspaceForWrite } from "../auth/resolve";
import type { Tx } from "../db/client";
import { uniqueViolation } from "../db/pg-errors";
import { tags } from "../db/schema/work";
import { Conflict, Forbidden, Invalid, NotFound } from "../errors";
import { eventActor } from "../events/actor";
import { uuidOrNull } from "../schemas/id";
import { tagName } from "../schemas/structure";
import type { WriteContext } from "../usecases/define";

type TagAction = "structure.create" | "structure.manage";
interface FoundTag {
  id: string;
  name: string;
  workspaceId: string;
}

async function tagById(
  tx: Tx,
  tagId: string,
  lock?: "no key update" | "update",
): Promise<FoundTag> {
  const id = uuidOrNull(tagId);
  if (id === null) throw new NotFound("tag");
  const query = tx
    .select({ id: tags.id, name: tags.name, workspaceId: tags.workspaceId })
    .from(tags)
    .where(eq(tags.id, id));
  const [tag] = await (lock === undefined ? query : query.for(lock));
  if (tag === undefined) throw new NotFound("tag");
  return tag;
}

/** Quien no ve los tags del workspace (un guest, que solo ve los de sus tareas) recibe 404, igual que
 * con uno que no existe; quien los ve sin poder cambiarlos (un token de lectura), 403. */
async function authorizeTag(tx: Tx, actor: Actor, action: TagAction, tag: FoundTag) {
  const workspace = { kind: "workspace", workspaceId: tag.workspaceId } as const;
  if (await can(tx, actor, action, workspace)) return;
  throw (await can(tx, actor, "workspace.subscribe", workspace))
    ? new Forbidden("tag", action)
    : new NotFound("tag");
}

/** El tag, con el permiso comprobado y sin bloquear nada: para leer. */
export async function tagToManage(
  tx: Tx,
  actor: Actor,
  tagId: string,
  action: TagAction,
): Promise<FoundTag> {
  const tag = await tagById(tx, tagId);
  await authorizeTag(tx, actor, action, tag);
  return tag;
}

/** El tag, bloqueado para cambiarlo y con el permiso comprobado. */
export async function manageTag(
  tx: Tx,
  actor: Actor,
  tagId: string,
  action: TagAction,
  lock: "no key update" | "update",
): Promise<FoundTag> {
  const { workspaceId } = await tagById(tx, tagId);
  // Workspace antes que el tag (el orden de work/resolve.ts).
  await lockWorkspaceForWrite(tx, workspaceId, "accept");
  const tag = await tagById(tx, tagId, lock);
  await authorizeTag(tx, actor, action, tag);
  return tag;
}

/** Escritura de un tag con su nombre único por workspace (sin distinguir mayúsculas): un nombre ya
 * usado, también por otra transacción a la vez, es un conflicto y no un error interno. Las
 * escrituras de tags de un workspace hacen turno: dos renombrados cruzados (A→B y B→A) se
 * esperarían en círculo en el índice único y Postgres abortaría uno con 40P01. */
export async function withUniqueTagName<T>(
  tx: Tx,
  workspaceId: string,
  write: (tx: Tx) => Promise<T>,
): Promise<T> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`foco.tags:${workspaceId}`}))`);
  try {
    return await tx.transaction(write);
  } catch (error) {
    if (uniqueViolation(error) === "tags_workspace_name_unique") throw new Conflict("tag_exists");
    throw error;
  }
}

/** Crea un tag del workspace, con su evento, para quien tiene `structure.create`. */
export async function newTag(
  { tx, emit }: Pick<WriteContext, "tx" | "emit">,
  actor: Actor,
  inWorkspace: string,
  typed: string,
): Promise<{ id: string; name: string }> {
  // `FOR KEY SHARE`: borrar el workspace espera a que el tag exista o no.
  const workspace = await lockWorkspaceForWrite(tx, inWorkspace, "accept");
  await authorize(tx, actor, "structure.create", workspace);
  const { workspaceId } = workspace;
  const name = tagName.safeParse(typed);
  if (!name.success) throw new Invalid("name_invalid", ["name"]);
  const id = await withUniqueTagName(tx, workspaceId, async (savepoint) => {
    const [row] = await savepoint
      .insert(tags)
      .values({ workspaceId, name: name.data })
      .returning({ id: tags.id });
    return row!.id;
  });
  await emit({
    type: "tag.created",
    workspaceId,
    actor: eventActor(actor),
    payload: { tagId: id, name: name.data },
  });
  return { id, name: name.data };
}
