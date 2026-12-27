// De un comentario al aviso en vivo (TRD §7, punto 4): outbox, cola y socket de verdad.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createComment, setAssignees } from "@foco/core";
import { sql } from "drizzle-orm";
import { issueToken } from "../../../packages/core/test/tokens";
import { addBoard, addProject, addTask } from "../../../packages/core/test/work";
import { type Client, connect, open, setUp, until } from "../test/support";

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
});
