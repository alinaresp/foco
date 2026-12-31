// Los comentarios de una tarea en la terminal y en el MCP (TRD §10): leerlos por hilos y escribir uno.
// Editar y borrar, solo en la web: un token no puede (PRD §16).
import { CliError, EXIT } from "./errors";
import { block, enclosed, plain } from "./output";
import { isId } from "./refs";
import type { Outputs, Session } from "./session";
import { forTask, noTask } from "./task-ref";

type Page = Outputs["comments"]["list"];
type Written = Page["threads"][number]["replies"][number];

/** Hilos que enseña la terminal. */
export const THREADS = 200;
/** Lo que cabe en una respuesta para un asistente. */
export const ANSWER_SIZE = 40_000;
export const OLDER = "Aviso: hay comentarios anteriores que no se muestran.\n";

const row = ({ commentId, author, attachments, ...comment }: Written) => ({
  commentId,
  author: author === null ? null : { handle: author.handle, name: author.name },
  automated: comment.automated,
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
/** `bodyTruncated`: el texto sigue; entero, en la web. */
type Row = ReturnType<typeof row> & { bodyTruncated?: true };

type Thread = Row & { replies: Row[] };

/** Desde dónde seguir hacia atrás: un hilo, o una respuesta dentro de él (`hilo/respuesta`). */
function parseBefore(typed: string): { thread: string; reply: string | null } {
  const [thread, reply, ...rest] = typed
    .toLowerCase()
    .split("/")
    .map((id) => id.trim());
  if (rest.length > 0 || ![thread, reply ?? thread].every((id) => isId(id ?? ""))) {
    throw new CliError(EXIT.usage, "`before` no vale: usa el de la respuesta anterior.", "usage");
  }
  return { thread: thread!, reply: reply ?? null };
}
/** El id siguiente: la API da los hilos anteriores a uno, y para seguir dentro de él hace falta él. */
const following = (id: string): string =>
  (BigInt(`0x${id.replaceAll("-", "")}`) + 1n)
    .toString(16)
    .padStart(32, "0")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

/** Tal como se envía: escapado, un texto puede ocupar varias veces más. */
export const sizeOf = (value: unknown) => enclosed(value).length;

/** El comentario, con su texto cortado si él solo no cabe: así siempre se puede seguir con el anterior. */
function fitted(comment: Row, size: number): Row {
  if (size === Infinity || sizeOf(comment) <= size) return comment;
  const cut = (length: number): Row => ({
    ...comment,
    // Sin dejar suelta media letra.
    bodyMd: comment.bodyMd.slice(0, length).replace(/[\ud800-\udbff]$/, ""),
    bodyTruncated: true,
  });
  let [fits, over] = [0, comment.bodyMd.length];
  while (over - fits > 1) {
    const half = Math.floor((fits + over) / 2);
    if (sizeOf(cut(half)) <= size) fits = half;
    else over = half;
  }
  return cut(fits);
}

/** Los últimos `most` hilos con sus respuestas, del más antiguo al más reciente. Con `size`, solo los que
 * caben en esos caracteres: del hilo que no cabe entero, sus últimas respuestas; siempre al menos algo. Un
 * comentario solo se corta si no cabe entero, y nunca por debajo de la mitad. El `before` que devuelve sigue desde ahí. */
export async function commentRows(
  opened: Session,
  ref: string,
  { most, size = Infinity, before }: { most: number; size?: number; before?: string | undefined },
) {
  const session = forTask(opened, ref);
  const from = before === undefined ? null : parseBefore(before);
  const read = (cursor: string | null): Promise<Page> =>
    session.read((api) => api.comments.list.query({ taskId: ref, cursor }), noTask(ref));
  let page = await read(
    from === null ? null : from.reply === null ? from.thread : following(from.thread),
  );
  const { total, timeZone } = page;
  const comments: Thread[] = [];
  let left = size;
  const done = (next: string | null) => ({
    timeZone,
    list: { comments: comments.toReversed(), total, truncated: next !== null, before: next },
  });
  for (;;) {
    for (const thread of page.threads.toReversed()) {
      const last = comments.at(-1)?.commentId;
      if (last !== undefined && comments.length === most) return done(last);
      const inside = from?.reply != null && thread.commentId === from.thread ? from.reply : null;
      const answers = thread.replies
        .filter(({ commentId }) => inside === null || commentId < inside)
        .map(row);
      // Se corta lo que no cabe ni en una respuesta con solo eso: el hilo y su última respuesta.
      const newest = answers.at(-1);
      const besides = newest === undefined ? 0 : sizeOf(newest);
      const root = fitted(row(thread), Math.max(size / 2, size - besides));
      const room = Math.max(size / 2, size - sizeOf(root));
      const all = answers.map((reply) => fitted(reply, room));
      left -= sizeOf(root);
      const replies: Row[] = [];
      for (const reply of all.toReversed()) {
        left -= sizeOf(reply);
        if (left < 0 && (last !== undefined || replies.length > 0)) break;
        replies.unshift(reply);
      }
      const whole = replies.length === all.length;
      if (last !== undefined && (left < 0 || !whole) && replies.length === 0) return done(last);
      comments.push({ ...root, replies });
      if (!whole) return done(`${thread.commentId}/${replies[0]!.commentId}`);
    }
    if (page.before === null) return done(null);
    if (comments.length >= most) return done(comments.at(-1)!.commentId);
    page = await read(page.before);
  }
}

/** Sin `editable`: comentar no exige poder cambiar la tarea. */
export async function addComment(session: Session, ref: string, bodyMd: string) {
  return forTask(session, ref).write(
    (api) => api.comments.create.mutate({ taskId: ref, bodyMd }),
    noTask(ref),
  );
}

/** El texto va tras una barra: ninguna línea suya puede pasar por otro comentario. */
export function commentLines({ comments }: { comments: Thread[] }, timeZone: string): string {
  const at = (instant: string) =>
    Temporal.Instant.from(instant)
      .toZonedDateTimeISO(timeZone)
      .toPlainDateTime()
      .toString({ smallestUnit: "minute" })
      .replace("T", " ");
  const lines = (comment: Row, head: string, indent: string) => {
    const who = comment.automated
      ? "Automatización"
      : comment.author === null
        ? "Alguien"
        : `@${plain(comment.author.handle)}`;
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
