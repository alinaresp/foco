// Sockets con token (F2-T09, TRD §8), como los abre el CLI: sin cookie ni `Origin`, y con `auth` como
// primer mensaje. Con Postgres, LISTEN y worker reales.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  deleteWorkspace,
  discardFocus,
  leaveWorkspace,
  markAllNotificationsRead,
  revokeToken,
  type Scope,
  setAssignees,
  startFocus,
} from "@foco/core";
import type { RealtimeEvent } from "@foco/core/realtime-protocol";
import { sql } from "drizzle-orm";
import { resetPassword } from "../../../packages/core/test/auth";
import { issueToken } from "../../../packages/core/test/tokens";
import { addBoard, addProject, addTask } from "../../../packages/core/test/work";
import { APP_URL, type Client, connect, handshake, open, setUp, until } from "../test/support";

const AUTH_MS = 400;
let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp({ listen: true, authTimeoutMs: AUTH_MS });
  await s.listening();
});
afterAll(() => s.tearDown());

type Person = Awaited<ReturnType<typeof s.account>>;
const issue = (
  person: Person,
  scopes: Scope[],
  expiresInDays: number | null = null,
  workspaceId: string | null = null,
) => issueToken(s.db, { actor: person.actor, name: "CLI", scopes, workspaceId, expiresInDays });

async function withToken(value: string): Promise<Client> {
  const client = await open(s.url);
  client.send({ t: "auth", token: value });
  await client.waitFor((m) => m.t === "ready");
  return client;
}
const eventsOf = (client: Client): RealtimeEvent[] =>
  client.messages.flatMap((m) => (m.t === "event" ? [m.event] : []));

describe("ws.token-auth-first-message", () => {
  test("sin `auth` a tiempo se cierra, y antes no dice nada", async () => {
    const client = await open(s.url);
    const started = performance.now();
    expect(await client.closed).toBe(1008);
    expect(performance.now() - started).toBeGreaterThan(AUTH_MS / 2);
    expect(client.messages).toEqual([]);
  });

  test("cualquier otro primer mensaje lo cierra; el `auth` que venga detrás no cuenta", async () => {
    const person = await s.account("ana@foco.test");
    const { value } = await issue(person, ["read"]);
    for (const first of [
      { t: "sub", channel: `user:${person.id}` },
      { t: "ping" },
      { t: "auth" },
      { t: "auth", token: value, userId: person.id },
    ]) {
      const client = await open(s.url);
      client.send(first);
      client.send({ t: "auth", token: value });
      expect(await client.closed).toBe(1008);
      expect(client.messages).toEqual([]);
    }
  });

  test("un segundo `auth`, o uno en un socket con cookie, lo cierra", async () => {
    const person = await s.account("bea@foco.test");
    const { value } = await issue(person, ["read"]);
    const twice = await withToken(value);
    twice.send({ t: "auth", token: value });
    expect(await twice.closed).toBe(1008);
    const browser = await connect(s.url, person.cookies);
    browser.send({ t: "auth", token: value });
    expect(await browser.closed).toBe(1008);
  });

  test("un token que no vale cierra con 4001, sin `ready`; ninguno, desde otro origen", async () => {
    const person = await s.account("carla@foco.test");
    const { token, value } = await issue(person, ["read"]);
    await revokeToken(s.db, { actor: person.actor, tokenId: token.tokenId });
    for (const wrong of [value, `foco_pat_${"A".repeat(43)}`, "", "x".repeat(150)]) {
      const client = await open(s.url);
      client.send({ t: "auth", token: wrong });
      expect(await client.closed).toBe(4001);
      expect(client.messages).toEqual([]);
    }
    expect(await handshake(s.worker.port, "/ws", { origin: "http://otro.test" })).toBe(403);
    // Con `Origin` es un navegador: lo suyo es la cookie.
    expect(await handshake(s.worker.port, "/ws", { origin: APP_URL })).toBe(401);
  });

  test("autenticado pasa el plazo abierto, y lo enviado justo detrás de `auth` se atiende", async () => {
    const person = await s.account("dora@foco.test");
    const { value } = await issue(person, ["read"]);
    const client = await open(s.url);
    client.send({ t: "auth", token: value });
    client.send({ t: "sub", channel: `user:${person.id}` });
    await client.waitFor((m) => m.t === "subscribed");
    expect(client.messages[0]).toEqual({ t: "ready" });
    await Bun.sleep(AUTH_MS * 1.5);
    client.send({ t: "ping" });
    await client.waitFor((m) => m.t === "pong");
    client.close();
  });
});

test("adv.token.bruteforce-ratelimit: abrir más conexiones no da más intentos a una IP", async () => {
  // Con el plazo de verdad para mandar `auth`: con el corto de este archivo, en un equipo cargado las
  // treinta a la vez se cerrarían por llegar tarde y no por el límite.
  const patient = await setUp({ listen: false });
  try {
    const person = await patient.account("mia@foco.test");
    const { value } = await issueToken(patient.db, {
      actor: person.actor,
      name: "CLI",
      scopes: ["read"],
      workspaceId: null,
      expiresInDays: null,
    });
    const attempt = async (token: string, ip: string) => {
      const client = await open(patient.url, { "x-forwarded-for": ip });
      client.send({ t: "auth", token });
      return Promise.race([
        client.closed,
        client.waitFor((m) => m.t === "ready").then(() => "ready"),
      ]);
    };
    const wrong = () => `foco_pat_${crypto.randomUUID().replaceAll("-", "").padEnd(43, "A")}`;
    // Los buenos no gastan.
    for (let i = 0; i < 25; i += 1) expect(await attempt(value, "10.0.0.1")).toBe("ready");
    const codes = await Promise.all(Array.from({ length: 30 }, () => attempt(wrong(), "10.0.0.1")));
    expect(codes.filter((code) => code === 4001)).toHaveLength(20);
    expect(codes.filter((code) => code === 1013)).toHaveLength(10);
    // Agotado, ni siquiera se mira si el siguiente vale; desde otra IP, sí.
    expect(await attempt(value, "10.0.0.1")).toBe(1013);
    expect(await attempt(value, "10.0.0.2")).toBe("ready");
  } finally {
    await patient.tearDown();
  }
});

describe("canales de un token", () => {
  test("ws.user-channel-not-spoofable: solo el suyo, y con `read` o `pomodoro`", async () => {
    const [person, other] = [await s.account("eva@foco.test"), await s.account("fina@foco.test")];
    const own = `user:${person.id}`;
    for (const [scopes, answer] of [
      [["read"], "subscribed"],
      [["pomodoro"], "subscribed"],
      [["write"], "error"],
    ] as [Scope[], string][]) {
      const client = await withToken((await issue(person, scopes)).value);
      expect((await client.sub(own)).t as string).toBe(answer);
      expect(await client.sub(`user:${other.id}`)).toMatchObject({ t: "error", code: "not_found" });
      client.close();
    }
  });

  test("un tablero exige `read` y poder leerlo", async () => {
    const [owner, outsider] = [
      await s.account("gala@foco.test"),
      await s.account("hugo@foco.test"),
    ];
    const workspaceId = await s.workspace("GAL", owner.id, []);
    const projectId = await addProject(s.db, { workspaceId });
    const { boardId } = await addBoard(s.db, { workspaceId, projectId });
    for (const [person, scopes, answer] of [
      [owner, ["read"], "subscribed"],
      [owner, ["write", "pomodoro"], "error"],
      [outsider, ["read"], "error"],
    ] as [Person, Scope[], string][]) {
      const client = await withToken((await issue(person, scopes)).value);
      for (const channel of [`board:${boardId}`, `project:${projectId}`, `ws:${workspaceId}`]) {
        expect((await client.sub(channel)).t as string).toBe(answer);
      }
      client.close();
    }
  });
});

describe("ws.token-pomodoro-scope-no-notifications", () => {
  test("con solo `pomodoro`, solo los de foco y sin su tarea, en vivo y al reconectar", async () => {
    const person = await s.account("ivan@foco.test");
    const [keep, gone] = [
      await s.workspace("IRI", person.id, []),
      await s.workspace("IRG", person.id, []),
    ];
    const projectId = await addProject(s.db, { workspaceId: keep });
    const board = await addBoard(s.db, { workspaceId: keep, projectId });
    const task = await addTask(s.db, {
      workspaceId: keep,
      boardId: board.boardId,
      columnId: board.columns.active,
      title: "Título que no debe salir",
    });
    const channel = `user:${person.id}`;
    const [focus, reader] = [
      await withToken((await issue(person, ["pomodoro"])).value),
      await withToken((await issue(person, ["read"])).value),
    ];
    await Promise.all([focus.sub(channel), reader.sub(channel)]);
    await startFocus(s.db, { actor: person.actor, kind: "focus" });
    await discardFocus(s.db, { actor: person.actor });
    await until(() => eventsOf(focus).length === 2);
    const since = eventsOf(focus)[1]!;

    await startFocus(s.db, { actor: person.actor, kind: "focus", taskId: task.id });
    await deleteWorkspace(s.db, {
      actor: person.actor,
      workspaceId: gone,
      confirmKey: "IRG",
    });
    await discardFocus(s.db, { actor: person.actor });
    await until(() => eventsOf(reader).length === 5 && eventsOf(focus).length === 4);
    expect(eventsOf(reader).map((e) => e.type)).toContain("workspace.deleted");
    expect(JSON.stringify(eventsOf(reader))).toContain(task.id);

    const again = await withToken((await issue(person, ["pomodoro"])).value);
    again.send({ t: "sub", channel, since: since.id, sinceAt: since.createdAt });
    await again.waitFor((m) => m.t === "subscribed");
    for (const client of [focus, again]) {
      const got = eventsOf(client);
      expect(got.length).toBeGreaterThanOrEqual(2);
      expect(got.every((e) => e.type.startsWith("pomodoro."))).toBe(true);
      const text = JSON.stringify(got);
      for (const secret of [task.id, "Título que no debe salir", keep, projectId, board.boardId]) {
        expect(text).not.toContain(secret);
      }
      client.close();
    }
    reader.close();
  });
});

describe("ws.token-workspace-bound", () => {
  test("solo se suscribe a lo de su workspace y, de su cuenta, no oye nada de otro", async () => {
    const [person, mate] = [await s.account("olga@foco.test"), await s.account("pepa@foco.test")];
    const build = async (key: string) => {
      const workspaceId = await s.workspace(key, mate.id, [[person.id, "admin"]]);
      const projectId = await addProject(s.db, { workspaceId });
      const { boardId, columns } = await addBoard(s.db, { workspaceId, projectId });
      const { id: taskId } = await addTask(s.db, {
        workspaceId,
        boardId,
        columnId: columns.active,
      });
      const channels = [
        `ws:${workspaceId}`,
        `project:${projectId}`,
        `board:${boardId}`,
        `task:${taskId}`,
      ];
      return { workspaceId, projectId, boardId, taskId, channels };
    };
    const [mine, other] = [await build("LIM"), await build("LIO")];
    const scopes: Scope[] = ["read", "pomodoro"];
    const bound = (await issue(person, scopes, null, mine.workspaceId)).value;
    const [client, all] = [
      await withToken(bound),
      await withToken((await issue(person, scopes)).value),
    ];
    for (const channel of mine.channels) {
      expect((await client.sub(channel)).t).toBe("subscribed");
    }
    for (const channel of other.channels) {
      expect(await client.sub(channel)).toMatchObject({ t: "error", code: "not_found" });
    }

    const channel = `user:${person.id}`;
    await Promise.all([client.sub(channel), all.sub(channel)]);
    const heard = (from: Client) =>
      from.messages.flatMap((m) => (m.t === "event" && m.channel === channel ? [m.event] : []));
    // Sin tarea no es de ningún workspace: lo oyen los dos, y sirve de punto de partida.
    await startFocus(s.db, { actor: person.actor, kind: "focus" });
    await discardFocus(s.db, { actor: person.actor });
    await until(() => heard(client).length === 2);
    // En vivo no llegan siempre por orden; el que reconecta puede recibir de nuevo los de antes.
    const first = heard(client).toSorted((a, b) => Number(a.seq) - Number(b.seq));
    const since = first[1]!;
    const known = new Set(first.map((event) => event.id));

    const assign = (taskId: string) =>
      setAssignees(s.db, { actor: mate.actor, taskId, userIds: [person.id] });
    const notices = (from: Client) =>
      heard(from).filter((event) => event.type === "notification.created").length;
    await assign(other.taskId);
    await until(() => notices(all) === 1);
    await startFocus(s.db, { actor: person.actor, kind: "focus", taskId: other.taskId });
    await discardFocus(s.db, { actor: person.actor });
    await until(() => heard(client).length === 4);
    // Antes de borrarlo: con el workspace se van sus eventos, y ya no habría nada que reenviar.
    const again = await withToken(bound);
    again.send({ t: "sub", channel, since: since.id, sinceAt: since.createdAt });
    await again.waitFor((m) => m.t === "subscribed");
    await deleteWorkspace(s.db, {
      actor: mate.actor,
      workspaceId: other.workspaceId,
      confirmKey: "LIO",
    });
    await assign(mine.taskId);
    await until(() => notices(all) === 2);
    await markAllNotificationsRead(s.db, {
      actor: person.actor,
      upTo: "ffffffff-ffff-7fff-bfff-ffffffffffff",
    });
    // Lo que leyó pudo ser de otro: al limitado no se le dice.
    await until(() => heard(all).some((event) => event.type === "notification.read"));
    await until(() => [client, again].every((some) => notices(some) === 1));
    await s.worker.drain();
    expect(JSON.stringify(heard(all))).toContain("workspace.deleted");

    for (const some of [client, again]) {
      const later = heard(some).filter((event) => !known.has(event.id));
      expect(later.map((event) => event.type).toSorted()).toEqual([
        "notification.created",
        "pomodoro.abandoned",
        "pomodoro.started",
      ]);
      const text = JSON.stringify(some.messages.filter((m) => m.t === "event"));
      for (const id of [other.workspaceId, other.projectId, other.boardId, other.taskId, "LIO"]) {
        expect(text).not.toContain(id);
      }
    }

    // Al salir de su workspace se cierran; el de todos sigue.
    await leaveWorkspace(s.db, { actor: person.actor, workspaceId: mine.workspaceId });
    expect(await Promise.all([client.closed, again.closed])).toEqual([4001, 4001]);
    all.send({ t: "ping" });
    await all.waitFor((m) => m.t === "pong");
    all.close();
  });
});

describe("credencial del socket", () => {
  test("adv.token.revoked-reuse: al revocarlo se cierran al momento sus sockets, y solo los suyos", async () => {
    const person = await s.account("juan@foco.test");
    const [one, two] = [await issue(person, ["read"]), await issue(person, ["read"])];
    const [a, b, other] = [
      await withToken(one.value),
      await withToken(one.value),
      await withToken(two.value),
    ];
    await revokeToken(s.db, { actor: person.actor, tokenId: one.token.tokenId });
    expect(await Promise.all([a.closed, b.closed])).toEqual([4001, 4001]);
    other.send({ t: "ping" });
    await other.waitFor((m) => m.t === "pong");
    other.close();
  });

  test("auth.password-reset-revokes-tokens: restablecer la contraseña cierra sus sockets", async () => {
    const person = await s.account("sara@foco.test");
    const client = await withToken((await issue(person, ["read"])).value);
    expect(await resetPassword(s.t, "sara@foco.test")).toBe(200);
    expect(await client.closed).toBe(4001);
  });

  test("sin aviso, lo cierra el repaso de credenciales; uno sin caducidad sigue", async () => {
    const quiet = await setUp({ listen: false });
    try {
      const person = await quiet.account("ana@foco.test");
      const make = () =>
        issueToken(quiet.db, {
          actor: person.actor,
          name: "CLI",
          scopes: ["read"],
          expiresInDays: null,
        });
      const [gone, kept] = [await make(), await make()];
      const clients: Client[] = [];
      for (const { value } of [gone, kept]) {
        const client = await open(quiet.url);
        client.send({ t: "auth", token: value });
        await client.waitFor((m) => m.t === "ready");
        clients.push(client);
      }
      await revokeToken(quiet.db, { actor: person.actor, tokenId: gone.token.tokenId });
      await quiet.worker.sweepCredentials();
      expect(await clients[0]!.closed).toBe(4001);
      clients[1]!.send({ t: "ping" });
      await clients[1]!.waitFor((m) => m.t === "pong");
    } finally {
      await quiet.tearDown();
    }
  });

  test("adv.token.expired-reuse: al caducar se cierra con 4001 y no recibe nada más", async () => {
    const person = await s.account("lola@foco.test");
    const { token, value } = await issue(person, ["pomodoro"], 1);
    await s.db
      .execute(sql`UPDATE api_tokens SET expires_at = clock_timestamp() + interval '1 second'
                           WHERE id = ${token.tokenId}`);
    const client = await withToken(value);
    await client.sub(`user:${person.id}`);
    expect(await client.closed).toBe(4001);
    await startFocus(s.db, { actor: person.actor, kind: "focus" });
    await s.worker.drain();
    expect(eventsOf(client)).toEqual([]);
    await discardFocus(s.db, { actor: person.actor });
  });
});
