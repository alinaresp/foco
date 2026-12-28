// Los comentarios de una tarea, de los hilos más recientes a los más antiguos por páginas y, dentro de
// cada una, en el orden en que se escribieron. Quien lee la tarea los lee, también en la papelera o en
// un proyecto archivado, donde ya no se escriben. El texto es Markdown sin tocar: lo limpia quien lo
// pinta (xss.markdown-fixtures).
import { and, asc, count, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { type Actor, authorize, can } from "../../auth/can";
import { attachments } from "../../db/schema/attachments";
import { comments, mentions } from "../../db/schema/comments";
import { Invalid } from "../../errors";
import { uuidOrNull } from "../../schemas/id";
import { accountCalendar } from "../../work/calendar";
import { peopleOf, type TaskPerson } from "../../work/people";
import { resolveProject } from "../../work/resolve";
import { COMMENTS_PER_PAGE } from "../../work/task-limits";
import { resolveTask } from "../../work/tasks";
import { readUseCase } from "../define";

export interface CommentAttachment {
  attachmentId: string;
  name: string;
  /** El de su contenido. */
  contentType: string;
  sizeBytes: number;
}

export interface TaskComment {
  commentId: string;
  /** `null` si se borró el comentario o la cuenta, o si lo escribió una regla. */
  author: TaskPerson | null;
  /** Lo escribió una regla de automatización. */
  automated: boolean;
  bodyMd: string;
  createdAt: string;
  edited: boolean;
  /** Se borró, pero tiene respuestas: solo queda su hueco. */
  deleted: boolean;
  /** Handles de `bodyMd` que son una mención; los demás son texto. */
  mentions: string[];
  attachments: CommentAttachment[];
  allowed: { edit: boolean; delete: boolean };
}

export interface CommentThread extends TaskComment {
  replies: TaskComment[];
}

export interface CommentList {
  threads: CommentThread[];
  /** Para pedir los hilos anteriores; `null` si no hay más. */
  before: string | null;
  /** Todos los de la tarea, sin los borrados. */
  total: number;
  /** La de quien mira, para las fechas. */
  timeZone: string;
}

export const listComments = readUseCase(
  "comments.list",
  async (
    tx,
    input: { actor: Actor; taskId: string; before?: string | null },
  ): Promise<CommentList> => {
    const { actor } = input;
    const task = await resolveTask(tx, input.taskId, undefined, actor);
    await authorize(tx, actor, "task.read", task);
    const { archived } = await resolveProject(tx, task.projectId);
    const live = !task.trashed && !archived;
    const canComment = live && (await can(tx, actor, "task.comment", task));
    const moderates = canComment && (await can(tx, actor, "comment.moderate", task));

    const asked = input.before ?? null;
    const before = asked === null ? null : uuidOrNull(asked);
    if (asked !== null && before === null) throw new Invalid("cursor_invalid", ["before"]);
    const fields = {
      commentId: comments.id,
      parentId: comments.parentId,
      authorId: comments.authorId,
      automated: comments.automated,
      bodyMd: comments.bodyMd,
      createdAt: sql<string>`to_char(${comments.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
      edited: sql<boolean>`${comments.editedAt} IS NOT NULL`,
      deleted: sql<boolean>`${comments.deletedAt} IS NOT NULL`,
    };
    const found = await tx
      .select(fields)
      .from(comments)
      .where(
        and(
          eq(comments.taskId, task.taskId),
          isNull(comments.parentId),
          before === null ? undefined : lt(comments.id, before),
        ),
      )
      .orderBy(desc(comments.id))
      .limit(COMMENTS_PER_PAGE + 1);
    const roots = found.slice(0, COMMENTS_PER_PAGE).toReversed();
    const rootIds = roots.map(({ commentId }) => commentId);
    const replies =
      rootIds.length === 0
        ? []
        : await tx
            .select(fields)
            .from(comments)
            .where(and(eq(comments.taskId, task.taskId), inArray(comments.parentId, rootIds)))
            .orderBy(asc(comments.id));
    const all = [...roots, ...replies];
    const mentioned =
      all.length === 0
        ? []
        : await tx
            .select({ commentId: mentions.commentId, handle: mentions.handle })
            .from(mentions)
            .where(
              inArray(
                mentions.commentId,
                all.map(({ commentId }) => commentId),
              ),
            )
            .orderBy(asc(mentions.handle));
    const files =
      all.length === 0
        ? []
        : await tx
            .select({
              commentId: attachments.commentId,
              attachmentId: attachments.id,
              name: attachments.name,
              contentType: attachments.contentType,
              sizeBytes: attachments.sizeBytes,
            })
            .from(attachments)
            .where(
              inArray(
                attachments.commentId,
                all.map(({ commentId }) => commentId),
              ),
            )
            .orderBy(asc(attachments.id));
    const attached = Map.groupBy(files, ({ commentId }) => commentId);
    const handles = Map.groupBy(mentioned, ({ commentId }) => commentId);
    const people = await peopleOf(
      tx,
      all.flatMap(({ authorId }) => (authorId === null ? [] : [authorId])),
    );
    const byId = new Map(people.map((person) => [person.userId, person]));
    const [total] = await tx
      .select({ n: count() })
      .from(comments)
      .where(and(eq(comments.taskId, task.taskId), isNull(comments.deletedAt)));

    const me = actor.via === "system" ? null : actor.userId;
    const shown = ({ authorId, parentId: _, ...row }: (typeof all)[number]): TaskComment => {
      // Un token no edita ni borra, aunque sea de quien lo escribió.
      const own =
        canComment &&
        actor.via === "session" &&
        !row.deleted &&
        authorId !== null &&
        authorId === me;
      return {
        ...row,
        author: byId.get(authorId ?? "") ?? null,
        mentions: (handles.get(row.commentId) ?? []).map(({ handle }) => handle),
        attachments: (attached.get(row.commentId) ?? []).map(
          ({ commentId: _comment, ...file }) => file,
        ),
        allowed: { edit: own, delete: own || (moderates && !row.deleted) },
      };
    };
    const byParent = Map.groupBy(replies, ({ parentId }) => parentId);
    return {
      threads: roots.map((root) => ({
        ...shown(root),
        replies: (byParent.get(root.commentId) ?? []).map(shown),
      })),
      before: found.length > COMMENTS_PER_PAGE ? rootIds[0]! : null,
      total: total!.n,
      timeZone: (await accountCalendar(tx, me)).timeZone,
    };
  },
);
