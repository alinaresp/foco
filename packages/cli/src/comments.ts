// Los comentarios de una tarea en la terminal y en el MCP (TRD §10): leerlos por hilos y escribir uno.
// Editar y borrar, solo en la web: un token no puede (PRD §16).
import { block, plain } from "./output";
import type { Outputs, Session } from "./session";
import { forTask, noTask } from "./task-ref";

type Page = Outputs["comments"]["list"];
type Written = Page["threads"][number]["replies"][number];

/** Hilos que enseña la terminal. */
export const THREADS = 200;
export const OLDER = "Aviso: hay comentarios anteriores que no se muestran.\n";

const row = ({ commentId, author, attachments, ...comment }: Written) => ({
  commentId,
  author: author === null ? null : { handle: author.handle, name: author.name },
  bodyMd: comment.bodyMd,
  createdAt: comment.createdAt,
  edited: comment.edited,
  deleted: comment.deleted,
  mentions: comment.mentions,
  attachments: attachments.map(({ name, contentType, sizeBytes }) => ({
    name,
    contentType,
    sizeBytes,
  })),
});
type Row = ReturnType<typeof row>;

/** Los últimos `most` hilos con sus respuestas, del más antiguo al más reciente. */
export async function commentRows(opened: Session, ref: string, most: number) {
  const session = forTask(opened, ref);
  const read = (cursor: string | null): Promise<Page> =>
    session.read((api) => api.comments.list.query({ taskId: ref, cursor }), noTask(ref));
  let page = await read(null);
  const { total, timeZone } = page;
  let threads = page.threads;
  while (page.before !== null && threads.length < most) {
    page = await read(page.before);
    threads = [...page.threads, ...threads];
  }
  return {
    timeZone,
    list: {
      comments: threads.slice(-most).map((thread) => ({
        ...row(thread),
        replies: thread.replies.map(row),
      })),
      total,
      truncated: page.before !== null || threads.length > most,
    },
  };
}

/** Sin `editable`: comentar no exige poder cambiar la tarea. */
export async function addComment(session: Session, ref: string, bodyMd: string) {
  return forTask(session, ref).write(
    (api) => api.comments.create.mutate({ taskId: ref, bodyMd }),
    noTask(ref),
  );
}

/** El texto va tras una barra: ninguna línea suya puede pasar por otro comentario. */
export function commentLines(
  { comments }: { comments: (Row & { replies: Row[] })[] },
  timeZone: string,
): string {
  const at = (instant: string) =>
    Temporal.Instant.from(instant)
      .toZonedDateTimeISO(timeZone)
      .toPlainDateTime()
      .toString({ smallestUnit: "minute" })
      .replace("T", " ");
  const lines = (comment: Row, head: string, indent: string) => {
    const who = comment.author === null ? "Alguien" : `@${plain(comment.author.handle)}`;
    const edited = comment.edited ? "  (editado)" : "";
    return [
      `${head}${who}  ${at(comment.createdAt)}${edited}\n`,
      comment.deleted
        ? `${indent}Comentario borrado.\n`
        : `${block(comment.bodyMd, `${indent}│ `)}\n`,
      ...comment.attachments.map(({ name }) => `${indent}Adjunto: ${plain(name)}\n`),
    ].join("");
  };
  return comments
    .map((thread) =>
      [lines(thread, "", "  "), ...thread.replies.map((one) => lines(one, "  ↳ ", "    "))].join(
        "",
      ),
    )
    .join("\n");
}
