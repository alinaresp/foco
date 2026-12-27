// Lo que lleva 30 días en la papelera se elimina para siempre (PRD §8.4). Lo hace el sistema, por tandas.
import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { inUuids } from "../../db/in-uuids";
import { organization } from "../../db/schema/auth";
import { boards, tasks } from "../../db/schema/work";
import { purgeTasks } from "../../work/purge";
import { NothingChanged, writeUseCase } from "../define";

const TRASH_DAYS = 30;

const parent = alias(tasks, "parent");

/** Cuántas ha eliminado, sin contar las subtareas que se van con su padre. */
export const purgeTrash = writeUseCase(
  "trash.purge",
  async ({ tx, emitAll }, input: { batch: number }): Promise<number> => {
    const old = lt(tasks.deletedAt, sql`now() - make_interval(days => ${TRASH_DAYS})`);
    // Primero el workspace, como quien lo borra: al revés se esperarían en círculo. El que se está
    // borrando se salta: sus tareas se van con él.
    const workspaces = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(inArray(organization.id, tx.select({ id: tasks.workspaceId }).from(tasks).where(old)))
      .orderBy(asc(organization.id))
      .for("key share", { skipLocked: true });
    if (workspaces.length === 0) throw new NothingChanged(0);
    const gone = await tx
      .select({
        taskId: tasks.id,
        workspaceId: tasks.workspaceId,
        projectId: boards.projectId,
        boardId: tasks.boardId,
        title: tasks.title,
        parentTaskId: tasks.parentId,
      })
      .from(tasks)
      .innerJoin(boards, eq(boards.id, tasks.boardId))
      .where(
        and(
          old,
          inUuids(
            tasks.workspaceId,
            workspaces.map(({ id }) => id),
          ),
          // Una subtarea cuyo padre también se va, con él.
          sql`NOT EXISTS (SELECT 1 FROM ${tasks} ${sql.identifier("parent")}
            WHERE ${parent.id} = ${tasks.parentId}
            AND ${parent.deletedAt} < now() - make_interval(days => ${TRASH_DAYS}))`,
        ),
      )
      .orderBy(asc(tasks.deletedAt), asc(tasks.id))
      .limit(input.batch)
      // La que se esté restaurando ahora mismo queda para otra pasada, que ya no la verá.
      .for("update", { of: tasks, skipLocked: true });
    if (gone.length === 0) throw new NothingChanged(0);
    await emitAll(await purgeTasks(tx, gone, { userId: null, client: "system" }));
    return gone.length;
  },
);
