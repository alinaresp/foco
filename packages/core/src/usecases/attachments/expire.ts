// Lo que se subió y nadie publicó en un día (TRD D104) deja de existir. Lo hace el sistema, por tandas.
import { and, asc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { inUuids } from "../../db/in-uuids";
import { attachments } from "../../db/schema/attachments";
import { organization } from "../../db/schema/auth";
import { boards, tasks } from "../../db/schema/work";
import { NothingChanged, writeUseCase } from "../define";

export const expireAttachments = writeUseCase(
  "attachments.expire",
  async ({ tx, emitAll }, input: { olderThanHours: number; batch: number }): Promise<number> => {
    const stale = and(
      isNull(attachments.commentId),
      lt(attachments.createdAt, sql`now() - make_interval(hours => ${input.olderThanHours})`),
    );
    // Primero el workspace, como quien lo borra: al revés se esperarían en círculo. El que se está
    // borrando se salta: sus adjuntos se van con él.
    const workspaces = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(
        inArray(
          organization.id,
          tx.select({ id: attachments.workspaceId }).from(attachments).where(stale),
        ),
      )
      .orderBy(asc(organization.id))
      .for("key share", { skipLocked: true });
    if (workspaces.length === 0) throw new NothingChanged(0);
    const drafts = tx
      .select({ id: attachments.id })
      .from(attachments)
      .where(
        and(
          stale,
          inUuids(
            attachments.workspaceId,
            workspaces.map(({ id }) => id),
          ),
        ),
      )
      .limit(input.batch)
      // El que se esté publicando ahora mismo queda para otra pasada, que ya no lo verá.
      .for("update", { skipLocked: true });
    const gone = await tx
      .delete(attachments)
      .where(inArray(attachments.id, drafts))
      .returning({ attachmentId: attachments.id, taskId: attachments.taskId });
    if (gone.length === 0) throw new NothingChanged(0);
    const places = await tx
      .select({
        taskId: tasks.id,
        title: tasks.title,
        workspaceId: tasks.workspaceId,
        boardId: tasks.boardId,
        projectId: boards.projectId,
      })
      .from(tasks)
      .innerJoin(boards, eq(boards.id, tasks.boardId))
      .where(
        inArray(
          tasks.id,
          gone.map(({ taskId }) => taskId),
        ),
      );
    const byTask = new Map(places.map((place) => [place.taskId, place]));
    await emitAll(
      gone.map(({ attachmentId, taskId }) => {
        const { title, ...place } = byTask.get(taskId)!;
        return {
          type: "attachment.removed" as const,
          ...place,
          actor: { userId: null, client: "system" as const },
          payload: { title, attachmentId },
        };
      }),
    );
    return gone.length;
  },
);
