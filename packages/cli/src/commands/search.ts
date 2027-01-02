// `foco search` y `foco notification`: encontrar algo y ponerse al día sin salir de la terminal.
import type { Command } from "commander";
import type { Io } from "../io";
import { json, plain } from "../output";
import {
  NOTIFICATIONS,
  notificationLines,
  notificationRows,
  readNotification,
  searchLines,
  searchRows,
} from "../search";
import { openSession } from "../session";

export function searchCommands(program: Command, io: Io, asJson: () => boolean): void {
  const print = (value: unknown, text: () => string) => io.out(asJson() ? json(value) : text());

  program
    .command("search")
    .description("Busca tareas y comentarios en el workspace activo")
    .argument("<consulta>", "palabras, o la clave de una tarea; entre comillas si son varias")
    .action(async (text: string) => {
      const found = await searchRows(await openSession(io), text);
      print(found, () => searchLines(found));
      if (found.truncated && !asJson()) {
        io.err("Aviso: hay más resultados. Añade alguna palabra para acotar.\n");
      }
    });

  const notification = program.command("notification").description("Tus notificaciones");
  notification
    .command("list")
    .description(
      "Muestra tus notificaciones de todos los workspaces que alcanza el token, las últimas primero",
    )
    .option("--before <id>", "las anteriores a esa")
    .action(async ({ before }: { before?: string }) => {
      const session = await openSession(io);
      const { list, timeZone } = await notificationRows(session, NOTIFICATIONS, before);
      print(list, () =>
        list.notifications.length === 0
          ? "No tienes notificaciones.\n"
          : notificationLines(list.notifications, timeZone),
      );
      if (list.truncated && !asJson()) {
        io.err(`Hay anteriores: foco notification list --before ${list.before}\n`);
      }
    });
  notification
    .command("read")
    .description("Marca una notificación como leída")
    .argument("<id>", "su id, el que enseña «foco notification list»")
    .action(async (id: string) => {
      const now = await readNotification(await openSession(io), id);
      print(now, () => `✔ Leída: ${plain(id)}\n`);
    });
}
