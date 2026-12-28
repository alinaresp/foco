// «Observadas con actividad reciente», el último grupo de Mis tareas (PRD §7.6, TRD D113): las que
// observa quien mira en un workspace y en las que otra persona ha hecho algo en los últimos días, con lo
// último que pasó. Las asignadas ya están en los demás grupos. Sin papelera ni proyectos archivados, y
// solo lo que hoy puede leer.
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { ActivityKind } from "../../activity/values";
import type { ActorClient } from "../../events/catalog";
import { signedBy } from "../../activity/signed-by";
import { kindOf } from "../../activity/views";
import { type Actor, authorize } from "../../auth/can";
import { resolveWorkspace } from "../../auth/resolve";
import { organization, user } from "../../db/schema/auth";
import { taskWatchers } from "../../db/schema/comments";
import { events } from "../../db/schema/events";
import { boards, projects, taskAssignees, tasks } from "../../db/schema/work";
import { Forbidden } from "../../errors";
import { parseStored, storedColumns } from "../../events/outbox";
import { accountCalendar } from "../../work/calendar";
import { isGuest } from "../../work/guest";
import { guestGrantReaches } from "../../work/tasks";
import { readUseCase } from "../define";

const RECENT_DAYS = 7;
const MOST = 20;

export interface WatchedTask {
  taskId: string;
  key: string;
  title: string;
  /** Lo último que hizo otra persona o una regla en ella; `actorName`, `null` si no lo firma nadie o si
   * ya no tiene cuenta. */
  last: { kind: ActivityKind; actorName: string | null; client: ActorClient; at: string };
}

const parent = alias(tasks, "parent");

export const watchedTasks = readUseCase(
  "tasks.watched",
  async (
    tx,
    input: { actor: Actor; workspaceId: string },
  ): Promise<{ timeZone: string; tasks: WatchedTask[] }> => {
    const { actor } = input;
    if (actor.via === "system") throw new Forbidden("account", "task.read");
    const { userId } = actor;
    const workspace = await resolveWorkspace(tx, input.workspaceId);
    await authorize(tx, actor, "workspace.read", workspace);
    const guest = await isGuest(tx, actor, workspace.workspaceId);
    // Lo último de cada tarea que no hizo quien mira. Fuera, lo privado (foco, avisos y archivos sin
    // publicar), quién la observa y cambiarla de sitio en su columna.
    const latest = sql`(SELECT one.seq FROM ${events} one
      WHERE one.task_id = ${tasks.id}
        AND (one.actor_id IS DISTINCT FROM ${userId} OR one.actor_client = 'automation')
        AND one.created_at > now() - make_interval(days => ${RECENT_DAYS})
        AND one.type NOT LIKE 'pomodoro.%' AND one.type NOT LIKE 'notification.%'
        AND one.type NOT LIKE 'attachment.%' AND one.type <> 'task.watching_changed'
        AND one.type NOT LIKE 'automation.%' AND one.type <> 'task.due_soon'
        AND NOT (one.type = 'task.moved'
          AND one.payload->>'fromColumnId' IS NOT DISTINCT FROM one.payload->>'toColumnId')
      ORDER BY one.seq DESC LIMIT 1)`;
    const rows = await tx
      .select({
        ...storedColumns,
        watchedId: tasks.id,
        key: sql<string>`${organization.key} || '-' || ${tasks.number}`,
        title: tasks.title,
        actorName: user.name,
      })
      .from(taskWatchers)
      .innerJoin(tasks, eq(tasks.id, taskWatchers.taskId))
      .innerJoin(organization, eq(organization.id, tasks.workspaceId))
      .innerJoin(boards, eq(boards.id, tasks.boardId))
      .innerJoin(projects, eq(projects.id, boards.projectId))
      .leftJoin(parent, eq(parent.id, tasks.parentId))
      .innerJoin(events, sql`${events.seq} = ${latest}`)
      .leftJoin(user, signedBy)
      .where(
        and(
          eq(taskWatchers.userId, userId),
          eq(tasks.workspaceId, workspace.workspaceId),
          isNull(tasks.deletedAt),
          isNull(parent.deletedAt),
          isNull(projects.archivedAt),
          sql`NOT EXISTS (SELECT 1 FROM ${taskAssignees}
            WHERE ${taskAssignees.taskId} = ${tasks.id} AND ${taskAssignees.userId} = ${userId})`,
          guest ? guestGrantReaches(userId) : undefined,
        ),
      )
      .orderBy(desc(events.seq))
      .limit(MOST);
    const { timeZone } = await accountCalendar(tx, userId);
    return {
      timeZone,
      tasks: rows.flatMap(({ watchedId, key, title, actorName, ...row }) => {
        const event = parseStored(row);
        // De un catálogo anterior: no se sabe contar.
        if (typeof event === "string") return [];
        return [
          {
            taskId: watchedId,
            key,
            title,
            last: {
              kind: kindOf(event),
              actorName,
              client: event.actorClient as ActorClient,
              at: event.createdAt,
            },
          },
        ];
      }),
    };
  },
);
