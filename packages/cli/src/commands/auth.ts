// `foco auth login|logout|whoami` (FLUJO §14). El token se pega o llega por la entrada estándar, nunca
// como argumento: lo vería cualquiera en la lista de procesos y quedaría en el historial.
import type { Command } from "commander";
import {
  credentialsPath,
  forgetCredentials,
  loadCredentials,
  saveCredentials,
} from "../credentials";
import { CliError, EXIT } from "../errors";
import type { Io } from "../io";
import { json, plain } from "../output";
import { onlyKey } from "../refs";
import { call, type Connection, connection, parseToken, parseUrl } from "../session";

const cancelled = () => new CliError(EXIT.unexpected, "Cancelado.", "cancelled");

async function askUrl(io: Io, option: string | undefined): Promise<string> {
  const known = option ?? (io.env["FOCO_URL"]?.trim() || undefined);
  if (known !== undefined) return parseUrl(known);
  // Un archivo estropeado no impide volver a entrar.
  const saved = (await loadCredentials(io).catch(() => null))?.url;
  if (io.interactive) {
    const answer = await io.askText("Dirección de tu Foco", saved ?? "https://");
    if (answer === null) throw cancelled();
    return parseUrl(answer);
  }
  if (saved !== undefined) return parseUrl(saved);
  throw new CliError(EXIT.usage, "Falta la dirección de Foco: usa --url.", "url_missing");
}

async function askToken(io: Io, url: string): Promise<string> {
  if (!io.interactive && io.inTty) {
    throw new CliError(
      EXIT.usage,
      "Aquí no se puede preguntar por el token sin que se vea al escribirlo. Pásalo por la entrada estándar.",
      "no_prompt",
    );
  }
  const answer = io.interactive
    ? await io.askSecret(`Pega tu token (créalo en ${url}/ajustes/tokens)`)
    : await io.readStdin();
  if (answer === null) throw cancelled();
  return parseToken(answer);
}

interface Workspace {
  key: string;
  name: string;
}

/** El workspace con el que se empieza: el único que alcanza el token o, si los alcanza todos, el que ya
 * usaba, si sigue en él, o el primero de su lista. */
async function firstWorkspace(
  io: Io,
  target: Connection,
  token: { scopes: readonly string[]; workspace: Workspace | null },
): Promise<Workspace | null> {
  if (token.workspace !== null) return token.workspace;
  if (!token.scopes.includes("read")) return null;
  const list = await call({ io, connection: target }, (api) => api.workspaces.list.query());
  const before = await loadCredentials(io).catch(() => null);
  const kept = before?.url === target.url ? before.workspace : null;
  return list.find((workspace) => workspace.key === kept) ?? list[0] ?? null;
}

export function authCommands(program: Command, io: Io, asJson: () => boolean): void {
  const auth = program.command("auth").description("Entrar y salir de Foco");

  auth
    .command("login")
    .description("Guarda un token creado en Ajustes › Tokens; sin terminal, lo lee de la entrada")
    .option("--url <dirección>", "dirección de tu Foco")
    .action(async (options: { url?: string }) => {
      const url = await askUrl(io, options.url);
      const target = { url, token: await askToken(io, url), workspace: null };
      const me = await call({ io, connection: target }, (api) => api.tokens.current.query());
      const workspace = await firstWorkspace(io, target, me.token);
      await saveCredentials(io, { ...target, workspace: workspace?.key ?? null });
      if (asJson()) {
        io.out(json({ url, account: me.account, workspace: workspace?.key ?? null }));
        return;
      }
      const active =
        workspace === null
          ? "sin workspace activo (elige uno con «foco workspace use»)"
          : `workspace activo: ${workspace.key} (${plain(workspace.name)})`;
      io.out(`✔ Sesión iniciada como @${plain(me.account.handle)} · ${active}\n`);
    });

  auth
    .command("logout")
    .description("Borra el token de este equipo (para que deje de valer, revócalo en la web)")
    .action(async () => {
      const saved = await loadCredentials(io).catch(() => null);
      const forgotten = await forgetCredentials(io);
      if (asJson()) io.out(json({ loggedOut: forgotten }));
      else if (!forgotten) io.out("No había ninguna sesión guardada.\n");
      else {
        const where = saved === null ? "Ajustes › Tokens" : `${saved.url}/ajustes/tokens`;
        io.out(
          `✔ Token borrado de este equipo. Sigue valiendo hasta que lo revoques en ${where}\n`,
        );
      }
    });

  auth
    .command("whoami")
    .description("Con qué cuenta, token y workspace se trabaja")
    .action(async () => {
      const target = await connection(io);
      const me = await call({ io, connection: target }, (api) => api.tokens.current.query(), {
        missing: `No existe el workspace ${target.workspace ?? ""} o no tienes acceso.`,
      });
      const { account, token } = me;
      const workspace = target.workspace ?? onlyKey(me);
      if (asJson()) {
        io.out(json({ url: target.url, account, workspace, token }));
        return;
      }
      const lines = [
        `Cuenta      @${plain(account.handle)} (${plain(account.name)})`,
        `Foco        ${target.url}`,
        `Workspace   ${workspace ?? "ninguno"}`,
        `Token       ${plain(token.name)} · ${token.prefix}…`,
        `Scopes      ${token.scopes.join(", ")}`,
        `Vale para   ${token.workspace === null ? "todos tus workspaces" : `solo ${token.workspace.key} (${plain(token.workspace.name)})`}`,
        `Guardado    ${given(io) ? "FOCO_TOKEN" : credentialsPath(io)}`,
      ];
      io.out(`${lines.join("\n")}\n`);
    });
}

const given = (io: Io) => (io.env["FOCO_TOKEN"] ?? "").trim() !== "";
