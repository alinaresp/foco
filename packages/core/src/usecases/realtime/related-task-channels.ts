// Canales a los que alcanza un evento que no pasa por ellos (TRD §8): el de la tarea de un foco
// terminado, cuyo tiempo dedicado cambia; el de la tarea padre, que muestra sus subtareas; y, al
// transferir una tarea, enviarla a la papelera o restaurarla, los de sus subtareas, que cambian con
// ella. Archivar o desarchivar un proyecto alcanza a sus tareas, y como pueden ser miles, solo a las que
// alguien está mirando (`open`); igual las columnas de un tablero. Un cambio de tags alcanza al `user:` de
// los guests conectados de ese workspace, que no pueden oír su canal; y lo que cambia la papelera o borra
// un comentario, al de quien tiene esa tarea y no su proyecto. Reciben un aviso sin contenido, que decide
// `filterRecipients`.
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { inUuids } from "../../db/in-uuids";
import { member } from "../../db/schema/auth";
import { grants } from "../../db/schema/grants";
import { tasks } from "../../db/schema/work";
import type { StoredEvent } from "../../events/outbox";
import {
  changesColumns,
  changesProjectTasks,
  changesSubtasks,
  changesTags,
  changesTaskTime,
  changesSharedTask,
  isDraftEvent,
  isFocusEvent,
} from "../../realtime/channels";
import {
  type ChannelKind,
  type ChannelName,
  parseChannel,
  taskChannel,
  userChannel,
} from "../../realtime/protocol";
import { resolveChannels } from "../../realtime/resolve";
import { grantsHearingTask, purgedParent } from "../../realtime/shared-task";
import { readUseCase } from "../define";

/** Los ids de los canales abiertos de ese tipo. */
const ofKind = (names: readonly string[], kind: ChannelKind): string[] =>
  names.flatMap((name) => {
    const channel = parseChannel(name);
    return channel?.kind === kind ? [channel.id] : [];
  });

export const relatedTaskChannels = readUseCase(
  "realtime.relatedTaskChannels",
  async (
    tx,
    input: {
      event: StoredEvent;
      /** Los canales con alguien suscrito ahora; se piden solo si hacen falta. */
      open: () => readonly string[];
    },
  ): Promise<ChannelName[]> => {
    const { event, open } = input;
    if (isDraftEvent(event)) return [];
    if (changesProjectTasks(event)) {
      const watched = open().filter((name) => parseChannel(name)?.kind === "task");
      if (watched.length === 0) return [];
      const resources = await resolveChannels(tx, watched);
      return watched.filter((name) => {
        const resource = resources.get(name);
        return resource?.kind === "task" && resource.projectId === event.projectId;
      });
    }
    if (changesColumns(event)) {
      const watched = ofKind(open(), "task");
      if (watched.length === 0 || event.boardId === null) return [];
      const rows = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.boardId, event.boardId), inUuids(tasks.id, watched)));
      return rows.map(({ id }) => taskChannel(id));
    }
    if (changesTags(event)) {
      const connected = ofKind(open(), "user");
      if (connected.length === 0 || event.workspaceId === null) return [];
      const rows = await tx
        .select({ id: member.userId })
        .from(member)
        .where(
          and(
            eq(member.organizationId, event.workspaceId),
            eq(member.role, "guest"),
            inUuids(member.userId, connected),
          ),
        );
      return rows.map(({ id }) => userChannel(id));
    }
    if (event.taskId === null) return [];
    if (isFocusEvent(event)) return changesTaskTime(event) ? [taskChannel(event.taskId)] : [];
    const parent = await tx
      .select({ id: tasks.parentId })
      .from(tasks)
      .where(and(eq(tasks.id, event.taskId), isNotNull(tasks.parentId)));
    const children = changesSubtasks(event)
      ? await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.parentId, event.taskId))
      : [];
    const goneFrom = purgedParent(event);
    const connected = changesSharedTask(event) ? ofKind(open(), "user") : [];
    const holders =
      connected.length === 0
        ? []
        : await tx
            .selectDistinct({ id: grants.userId })
            .from(grants)
            .where(
              and(
                inUuids(grants.userId, connected),
                grantsHearingTask({
                  type: sql`${event.type}::text`,
                  taskId: sql`${event.taskId}::uuid`,
                  workspaceId: sql`${event.workspaceId}::uuid`,
                  parentId: sql`${goneFrom}::text`,
                }),
              ),
            );
    return [
      ...[...parent, ...children].flatMap(({ id }) => (id === null ? [] : [taskChannel(id)])),
      ...(goneFrom === null ? [] : [taskChannel(goneFrom)]),
      ...holders.map(({ id }) => userChannel(id)),
    ];
  },
);
