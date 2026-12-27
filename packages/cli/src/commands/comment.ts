// `foco comment`: leer los comentarios de una tarea y escribir uno.
import type { Command } from "commander";
import { addComment, commentLines, commentRows, OLDER, THREADS } from "../comments";
import type { Io } from "../io";
import { json, plain } from "../output";
import { openSession } from "../session";
import { REF } from "../task-ref";

export function commentCommands(program: Command, io: Io, asJson: () => boolean): void {
  const print = (value: unknown, text: () => string) => io.out(asJson() ? json(value) : text());
  const comment = program.command("comment").description("Comentarios de una tarea");

  comment
    .command("list")
    .description("Muestra los comentarios de una tarea, con sus respuestas")
    .argument("<tarea>", REF)
    .action(async (ref: string) => {
      const { list, timeZone } = await commentRows(await openSession(io), ref, { most: THREADS });
      print(list, () =>
        list.comments.length === 0 ? "No hay comentarios.\n" : commentLines(list, timeZone),
      );
      if (list.truncated && !asJson()) io.err(OLDER);
    });

  comment
    .command("add")
    .description("Comenta en una tarea; con @persona, la mencionas")
    .argument("<tarea>", REF)
    .argument("<texto>", "el comentario, en Markdown")
    .action(async (ref: string, text: string) => {
      const made = await addComment(await openSession(io), ref, text);
      print(made, () => `✔ Comentario añadido a ${plain(ref)}\n`);
    });
}
