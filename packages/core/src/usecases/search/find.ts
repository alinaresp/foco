// Búsqueda (PRD §12, FLUJO §20, TRD D110): texto completo en las tareas y los comentarios de un
// workspace, y la tarea de una clave exacta. Nunca salen las de la papelera (ni sus subtareas) ni las
// de un proyecto archivado. A un guest, solo lo que hoy puede leer: el filtro de grants de D49 va en
// la misma sentencia, así que lo oculto ni ocupa sitio ni se nota en cuántos hay.
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Actor, authorize } from "../../auth/can";
import { resolveWorkspace } from "../../auth/resolve";
import { member, organization, user } from "../../db/schema/auth";
import { comments } from "../../db/schema/comments";
import { boards, columns, projects, tasks } from "../../db/schema/work";
import { Forbidden, Invalid, NotFound } from "../../errors";
import { SEARCH_LIMIT, searchQuery } from "../../schemas/search";
import { excerptOf } from "../../search/excerpt";
import { guestGrantReaches, TASK_KEY } from "../../work/tasks";
import { readUseCase } from "../define";

export interface FoundTask {
  taskId: string;
  key: string;
  title: string;
  columnName: string;
}

export interface FoundComment {
  commentId: string;
  /** La tarea donde está. */
  key: string;
  title: string;
  /** `null` si la cuenta ya no existe. */
  authorName: string | null;
  /** Un trozo del comentario, sin saltos de línea: contenido de otra persona, Markdown sin limpiar. */
  excerpt: string;
}

export interface Found {
  /** La de la clave exacta, si la hay, va la primera. */
  tasks: FoundTask[];
  comments: FoundComment[];
  /** Si hay más de los que se devuelven. */
  more: { tasks: boolean; comments: boolean };
}

const parent = alias(tasks, "parent");

export const find = readUseCase(
  "search.find",
  async (tx, input: { actor: Actor; workspaceId: string; text: string }): Promise<Found> => {
    const { actor } = input;
    if (actor.via === "system") throw new Forbidden("account", "task.read");
    const parsed = searchQuery.safeParse(input.text);
    if (!parsed.success) throw new Invalid("text_invalid", ["text"]);
    const query = parsed.data;
    const { workspaceId } = await resolveWorkspace(tx, input.workspaceId);
    await authorize(tx, actor, "workspace.read", { kind: "workspace", workspaceId });
    const [membership] = await tx
      .select({ role: member.role, key: organization.key })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(and(eq(member.organizationId, workspaceId), eq(member.userId, actor.userId)));
    if (membership === undefined) throw new NotFound("workspace");

    const visible = and(
      eq(tasks.workspaceId, workspaceId),
      isNull(tasks.deletedAt),
      // Una subtarea de un padre en la papelera tampoco: está allí con él.
      isNull(parent.deletedAt),
      isNull(projects.archivedAt),
      membership.role === "guest" ? guestGrantReaches(actor.userId) : undefined,
    );
    // La consulta va como parámetro: la función la parte en palabras, sin operadores.
    const wanted = sql`public.foco_search_query(${query})`;
    const named = TASK_KEY.exec(query);
    // Las tareas se numeran desde el 1: con 0 no es ninguna.
    const number = named?.[1]!.toUpperCase() === membership.key ? Number(named[2]) : 0;
    const exact = eq(tasks.number, number);

    const foundTasks = await tx
      .select({
        taskId: tasks.id,
        number: tasks.number,
        title: tasks.title,
        columnName: columns.name,
      })
      .from(tasks)
      .innerJoin(boards, eq(boards.id, tasks.boardId))
      .innerJoin(projects, eq(projects.id, boards.projectId))
      .innerJoin(columns, eq(columns.id, tasks.columnId))
      .leftJoin(parent, eq(parent.id, tasks.parentId))
      .where(and(visible, or(sql`${tasks.searchVector} @@ ${wanted}`, exact)))
      .orderBy(
        desc(exact),
        sql`ts_rank(${tasks.searchVector}, ${wanted}) DESC NULLS LAST`,
        desc(tasks.number),
      )
      .limit(SEARCH_LIMIT + 1);

    const foundComments = await tx
      .select({
        commentId: comments.id,
        number: tasks.number,
        title: tasks.title,
        authorName: user.name,
        bodyMd: comments.bodyMd,
      })
      .from(comments)
      .innerJoin(tasks, eq(tasks.id, comments.taskId))
      .innerJoin(boards, eq(boards.id, tasks.boardId))
      .innerJoin(projects, eq(projects.id, boards.projectId))
      .leftJoin(parent, eq(parent.id, tasks.parentId))
      .leftJoin(user, eq(user.id, comments.authorId))
      .where(and(visible, isNull(comments.deletedAt), sql`${comments.searchVector} @@ ${wanted}`))
      .orderBy(sql`ts_rank(${comments.searchVector}, ${wanted}) DESC`, desc(comments.id))
      .limit(SEARCH_LIMIT + 1);

    const keyOf = (number: number) => `${membership.key}-${number}`;
    return {
      tasks: foundTasks
        .slice(0, SEARCH_LIMIT)
        .map(({ number, ...task }) => ({ ...task, key: keyOf(number) })),
      comments: foundComments.slice(0, SEARCH_LIMIT).map(({ number, bodyMd, ...comment }) => ({
        ...comment,
        key: keyOf(number),
        excerpt: excerptOf(bodyMd, query),
      })),
      more: {
        tasks: foundTasks.length > SEARCH_LIMIT,
        comments: foundComments.length > SEARCH_LIMIT,
      },
    };
  },
);
