// De un comentario al aviso en vivo (TRD §7, punto 4): outbox, cola y socket de verdad.
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  createComment,
  createLogger,
  type Jobs,
  removeMember,
  setAssignees,
  updateTask,
} from "@foco/core";
import { sql } from "drizzle-orm";
import { issueToken } from "../../../packages/core/test/tokens";
import { addBoard, addProject, addTask } from "../../../packages/core/test/work";
import { APP_URL, type Client, connect, open, setUp, until } from "../test/support";
import { handleJobs } from "./jobs";

let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp({ listen: true });
  await s.listening();
});
afterAll(() => s.tearDown());

const typesOf = (client: Client) =>
  client.messages.flatMap((m) => (m.t === "event" ? [m.event.type] : []));

test("ws.token-pomodoro-scope-no-notifications: la mención y la asignación llegan a su cuenta, no a ese token", async () => {
  const [owner, person] = [await s.account("ana@foco.test"), await s.account("bea@foco.test")];
  const workspaceId = await s.workspace("AVI", owner.id, [[person.id, "member"]]);
  const board = await addBoard(s.db, {
    workspaceId,
    projectId: await addProject(s.db, { workspaceId }),
  });
  const { id: taskId } = await addTask(s.db, {
    workspaceId,
    boardId: board.boardId,
    columnId: board.columns.active,
  });
  const { value } = await issueToken(s.db, {
    actor: person.actor,
    name: "CLI",
    scopes: ["pomodoro"],
    expiresInDays: null,
  });
  const [web, author, focus] = [
    await connect(s.url, person.cookies),
    await connect(s.url, owner.cookies),
    await open(s.url),
  ];
  focus.send({ t: "auth", token: value });
  await focus.waitFor((m) => m.t === "ready");
  await Promise.all([
    web.sub(`user:${person.id}`),
    focus.sub(`user:${person.id}`),
    author.sub(`user:${owner.id}`),
    author.sub(`ws:${workspaceId}`),
  ]);

  const { rows } = (await s.db.execute(
    sql`SELECT handle FROM "user" WHERE id = ${person.id}`,
  )) as unknown as { rows: [{ handle: string }] };
  await createComment(s.db, { actor: owner.actor, taskId, bodyMd: `Hola, @${rows[0].handle}` });
  await setAssignees(s.db, { actor: owner.actor, taskId, userIds: [person.id] });
  await until(() => typesOf(web).length === 2);
  expect(typesOf(web)).toEqual(["notification.created", "notification.created"]);
  expect(JSON.stringify(web.messages)).not.toContain(taskId);
  // Quien actuó no se entera de los avisos, ni por el canal del workspace.
  await until(() => typesOf(author).includes("task.assignees_changed"));
  expect(typesOf(author)).not.toContain("notification.created");
  expect(typesOf(focus)).toEqual([]);
  for (const client of [web, author, focus]) client.close();

  // Y por email, con su enlace; a quien actuó, ninguno.
  await until(async () => (await s.mailbox.list({ to: "bea@foco.test" })).length === 2);
  const mails = await s.mailbox.list({ to: "bea@foco.test" });
  expect(mails.map(({ kind }) => kind)).toEqual(["notification", "notification"]);
  // Sin contar con el orden: los dos jobs pueden ser del mismo instante.
  const subjects = mails.map(({ subject }) => subject);
  for (const said of ["te asignó AVI-1 ", "te mencionó en AVI-1 "]) {
    expect(subjects.filter((subject) => subject.includes(said))).toHaveLength(1);
  }
  for (const { text } of mails) expect(text).toContain(`${APP_URL}/t/AVI-1`);
  expect(await s.mailbox.list({ to: "ana@foco.test" })).toEqual([]);
});

test("notifications.access-rechecked-on-send: cambiar lo que dice o perder el acceso con el email ya preparado", async () => {
  const [owner, person] = [await s.account("carla@foco.test"), await s.account("dora@foco.test")];
  const workspaceId = await s.workspace("PER", owner.id, [[person.id, "member"]]);
  const board = await addBoard(s.db, {
    workspaceId,
    projectId: await addProject(s.db, { workspaceId }),
  });
  const { id: taskId } = await addTask(s.db, {
    workspaceId,
    boardId: board.boardId,
    columnId: board.columns.active,
  });
  await setAssignees(s.db, { actor: owner.actor, taskId, userIds: [person.id] });
  const notificationId = async () =>
    (
      (await s.db.execute(
        sql`SELECT id FROM notifications WHERE user_id = ${person.id}`,
      )) as unknown as { rows: { id: string }[] }
    ).rows[0]?.id;
  await until(async () => (await notificationId()) !== undefined);
  // Que el worker de la prueba acabe con el suyo: si no, su sitio del cupo aparecería a mitad.
  await until(async () => (await s.mailbox.list({ to: "dora@foco.test" })).length === 1);
  let run: ((data: { notificationId: string }) => Promise<void>) | undefined;
  const jobs = {
    onEventProcess: async () => {},
    onFocusComplete: async () => {},
    onNotificationEmail: async (handler: typeof run) => void (run = handler),
  } as unknown as Jobs;
  const asked: boolean[] = [];
  const titles: string[] = [];
  let quotaFull = true;
  const reserved = async () =>
    (
      await s.db.execute<{ fresh: boolean }>(
        sql`SELECT reserved_at > now() - interval '1 minute' AS fresh FROM notification_emails`,
      )
    ).rows;
  await handleJobs(jobs, {
    db: s.db,
    log: createLogger({ service: "worker", level: "silent" }),
    appUrl: APP_URL,
    mailer: {
      notification: async ({ resource }, stillDue) => {
        if (quotaFull) {
          asked.push(await stillDue());
          return;
        }
        if (resource.type === "task") titles.push(resource.title);
        // La primera vez cambia lo que dice: se prepara otra vez, con lo de ahora.
        if (titles.length === 1) {
          await updateTask(s.db, { actor: owner.actor, taskId, changes: { title: "Otro título" } });
          asked.push(await stillDue());
          return;
        }
        asked.push(await stillDue());
        await removeMember(s.db, { actor: owner.actor, workspaceId, userId: person.id });
        asked.push(await stillDue());
      },
    },
  });
  // notifications.email-flood: sin sitio en el cupo de quien lo provoca, no sale.
  await s.db.execute(sql`DELETE FROM notification_emails`);
  await s.db.execute(sql`INSERT INTO notification_emails (notification_id, user_id, actor_id)
    SELECT gen_random_uuid(), ${person.id}, ${owner.id} FROM generate_series(1, 40)`);
  await run!({ notificationId: (await notificationId())! });
  expect(asked.splice(0)).toEqual([false]);
  await s.db.execute(sql`DELETE FROM notification_emails`);
  quotaFull = false;
  await run!({ notificationId: (await notificationId())! });
  // Al final no salió: no gasta sitio.
  expect(await reserved()).toEqual([]);
  expect(asked).toEqual([false, true, false]);
  expect(titles).toHaveLength(2);
  expect(titles[1]).toBe("Otro título");

  // Un reintento que ya no tiene nada que mandar no devuelve el sitio del intento anterior: aunque no
  // conste, aquel email pudo salir.
  for (const sent of [false, true]) {
    await s.db.execute(sql`DELETE FROM notification_emails`);
    await s.db
      .execute(sql`INSERT INTO notification_emails (notification_id, user_id, actor_id, sent_at)
      SELECT id, ${person.id}, ${owner.id}, CASE WHEN ${sent} THEN now() END
      FROM notifications WHERE user_id = ${person.id}`);
    await run!({ notificationId: (await notificationId())! });
    expect(await reserved()).toHaveLength(1);
  }
  expect(titles).toHaveLength(2);
});

test("notifications.email-flood: la hora cuenta desde que sale, no desde el primer intento", async () => {
  const [owner, person] = [await s.account("gala@foco.test"), await s.account("hugo@foco.test")];
  const workspaceId = await s.workspace("CUP", owner.id, [[person.id, "member"]]);
  const board = await addBoard(s.db, {
    workspaceId,
    projectId: await addProject(s.db, { workspaceId }),
  });
  const { id: taskId } = await addTask(s.db, {
    workspaceId,
    boardId: board.boardId,
    columnId: board.columns.active,
  });
  await setAssignees(s.db, { actor: owner.actor, taskId, userIds: [person.id] });
  const found = async <T extends Record<string, unknown>>(table: string) =>
    (
      await s.db.execute<T>(
        sql`SELECT * FROM ${sql.identifier(table)} WHERE user_id = ${person.id}`,
      )
    ).rows;
  // Que el worker de la prueba acabe con el suyo, también de apuntarlo.
  await until(async () => (await s.mailbox.list({ to: "hugo@foco.test" })).length === 1);
  await until(async () => (await found("notification_emails"))[0]?.["sent_at"] != null);
  const [notification] = await found<{ id: string }>("notifications");
  let run: ((data: { notificationId: string }) => Promise<void>) | undefined;
  let refuse = true;
  await handleJobs(
    {
      onEventProcess: async () => {},
      onFocusComplete: async () => {},
      onNotificationEmail: async (handler: typeof run) => void (run = handler),
    } as unknown as Jobs,
    {
      db: s.db,
      log: createLogger({ service: "worker", level: "silent" }),
      appUrl: APP_URL,
      mailer: {
        notification: async (_params, stillDue) => {
          expect(await stillDue()).toBe(true);
          if (refuse) throw new Error("el proveedor lo rechaza");
        },
      },
    },
  );
  const data = { notificationId: notification!.id };
  await s.db.execute(sql`DELETE FROM notification_emails WHERE user_id = ${person.id}`);
  await expect(run!(data)).rejects.toThrow("el proveedor lo rechaza");
  // Sigue con su sitio mientras se reintenta, y también si para entonces ya no hay nada que mandar: el
  // intento que falló pudo salir.
  expect(await found("notification_emails")).toHaveLength(1);
  await s.db.execute(sql`UPDATE notifications SET read_at = now() WHERE user_id = ${person.id}`);
  await run!(data);
  expect(await found("notification_emails")).toHaveLength(1);
  await s.db.execute(sql`UPDATE notifications SET read_at = NULL WHERE user_id = ${person.id}`);
  await s.db.execute(sql`UPDATE notification_emails SET reserved_at = now() - interval '50 minutes'
    WHERE user_id = ${person.id}`);
  refuse = false;
  await run!(data);
  const { rows } = await s.db.execute<{ fresh: boolean }>(
    sql`SELECT reserved_at > now() - interval '1 minute' AS fresh FROM notification_emails
      WHERE user_id = ${person.id}`,
  );
  expect(rows).toEqual([{ fresh: true }]);
});
