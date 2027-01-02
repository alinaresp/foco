// events.process: de un evento confirmado, a quién se avisa (TRD §7, punto 4; PRD §11).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { member } from "../../db/schema/auth";
import { taskWatchers } from "../../db/schema/comments";
import { events } from "../../db/schema/events";
import { grants } from "../../db/schema/grants";
import { notifications } from "../../db/schema/notifications";
import { emit } from "../../events/emit";
import { deleteColumn } from "../columns/delete";
import { createComment } from "../comments/create";
import { deleteComment } from "../comments/delete";
import { updateComment } from "../comments/update";
import { createInvitation } from "../invitations/create";
import { moveTask } from "../tasks/move";
import { setAssignees } from "../tasks/set-assignees";
import { trashTask } from "../tasks/trash";
import { setWatching } from "../tasks/watch";
import { processEvent } from "./process";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
});
// Un mundo por test: los observadores y los accesos de uno no son los de otro.
beforeEach(async () => {
  // `events` no se vacía (hay un trigger que lo impide): solo aquí.
  await db.execute(sql`SET session_replication_role = replica`);
  await db.execute(sql`TRUNCATE organization, "user" CASCADE`);
  await db.execute(sql`SET session_replication_role = DEFAULT`);
  world = await createWorld(db);
});
afterAll(async () => {
  await db.close();
});

const as = (who: WorldPerson) => session(world.people[who]);
const portada = () => world.work.tasks.portada.id;
const nameOf = (id: string) =>
  Object.entries(world.people).find(([, userId]) => userId === id)?.[0] ?? id;

/** El último evento de ese tipo. */
async function last(type: string): Promise<string> {
  const [row] = await db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.type, type))
    .orderBy(sql`${events.seq} DESC`)
    .limit(1);
  return row!.id;
}

/** Procesa un evento y dice a quién se avisó y de qué. */
async function told(eventId: string): Promise<Record<string, string>> {
  expect(await processEvent(db, { eventId })).toBe("processed");
  const rows = await db
    .select({ userId: notifications.userId, kind: notifications.kind })
    .from(notifications)
    .where(eq(notifications.eventId, eventId));
  return Object.fromEntries(rows.map(({ userId, kind }) => [nameOf(userId), kind]));
}

const comment = (who: WorldPerson, bodyMd: string, replyTo?: string) =>
  createComment(db, {
    actor: as(who),
    taskId: portada(),
    bodyMd,
    ...(replyTo === undefined ? {} : { replyTo }),
  });
const watch = (who: WorldPerson, taskId = portada()) =>
  setWatching(db, { actor: as(who), taskId, watching: true });

test("un evento confirmado del que no se avisa a nadie se procesa sin más", async () => {
  const { id } = await db.transaction((tx) =>
    emit(tx, {
      type: "workspace.deleted",
      workspaceId: null,
      actor: { userId: crypto.randomUUID(), client: "web" },
      payload: { workspaceId: crypto.randomUUID(), key: "PRO", memberIds: [] },
    }),
  );
  expect(await told(id)).toEqual({});
});

test("un evento inexistente o que no valida se salta", async () => {
  expect(await processEvent(db, { eventId: crypto.randomUUID() })).toBe("skipped");
  const result = (await db.execute(
    sql`INSERT INTO events (type, actor_id, actor_client, payload) VALUES ('pomodoro.desconocido', uuidv7(), 'system', '{}')
        RETURNING id`,
  )) as unknown as { rows: { id: string }[] };
  expect(await processEvent(db, { eventId: result.rows[0]!.id })).toBe("skipped");
});

describe("comentarios", () => {
  test("a cada persona, un solo aviso: mención antes que respuesta y que observar", async () => {
    await comment("guestComment", "Primero");
    const { commentId } = await comment("admin", "¿Lo veis?");
    await comment("member", "Yo sí", commentId);
    await watch("owner");
    await watch("guestView");
    await comment("guestComment", "Hola, @member", commentId);
    expect(await told(await last("comment.created"))).toEqual({
      member: "mention",
      admin: "reply",
      owner: "comment",
      guestView: "comment",
    });
  });

  test("editar avisa solo a quien se menciona por primera vez", async () => {
    await watch("owner");
    const { commentId } = await comment("member", "Hola, @admin");
    await updateComment(db, {
      actor: as("member"),
      taskId: portada(),
      commentId,
      bodyMd: "Hola, @admin y @guest_edit",
    });
    expect(await told(await last("comment.updated"))).toEqual({ guestEdit: "mention" });
  });

  test("ni de un comentario ya borrado ni de una mención que ya se quitó", async () => {
    await watch("owner");
    const first = await comment("member", "Hola, @admin");
    const created = await last("comment.created");
    await deleteComment(db, { actor: as("member"), taskId: portada(), commentId: first.commentId });
    expect(await told(created)).toEqual({});

    const second = await comment("member", "Hola, @admin");
    const again = await last("comment.created");
    await updateComment(db, {
      actor: as("member"),
      taskId: portada(),
      commentId: second.commentId,
      bodyMd: "Hola",
    });
    expect(await told(again)).toEqual({ owner: "comment" });
  });
});

describe("asignaciones, cambios de columna y accesos", () => {
  test("a quien se asigna, no a quien ya lo estaba ni a quien se quita", async () => {
    const assign = (names: WorldPerson[]) =>
      setAssignees(db, {
        actor: as("owner"),
        taskId: portada(),
        userIds: names.map((name) => world.people[name]),
      });
    await assign(["member"]);
    expect(await told(await last("task.assignees_changed"))).toEqual({ member: "assignment" });
    await assign(["admin"]);
    const added = await last("task.assignees_changed");
    await assign(["guestEdit"]);
    // Cuando se procesa, admin ya no está asignado.
    expect(await told(added)).toEqual({});
  });

  test("un cambio de columna avisa a quien observa; cambiar de sitio dentro de ella, no", async () => {
    const { active } = world.work.boards.tablero.columns;
    await watch("admin");
    await moveTask(db, { actor: as("member"), taskId: portada(), columnId: active });
    expect(await told(await last("task.moved"))).toEqual({ admin: "task_moved" });
    // «Texto» ya está en esa columna: pasar por encima de ella es solo cambiar de sitio.
    await moveTask(db, {
      actor: as("member"),
      taskId: portada(),
      columnId: active,
      afterTaskId: null,
    });
    expect(await told(await last("task.moved"))).toEqual({});
  });

  test("borrar una columna no llena de avisos a quien observa sus tareas", async () => {
    const { not_started, active } = world.work.boards.tablero.columns;
    await watch("member");
    await deleteColumn(db, {
      actor: as("admin"),
      columnId: not_started,
      targetColumnId: active,
    });
    expect(await told(await last("task.moved"))).toEqual({});
  });

  test("a quien se le comparte un proyecto o una tarea", async () => {
    const share = (resourceType: "project" | "task", resourceId: string) =>
      createInvitation(db, {
        actor: as("owner"),
        workspaceId: world.workspaces.foc,
        email: "guest_view@foco.test",
        role: "guest",
        grant: { resourceType, resourceId, level: "edit" },
      });
    await share("project", world.resources.project);
    expect(await told(await last("grant.created"))).toEqual({ guestView: "shared" });
    await share("task", world.work.tasks.nomina.id);
    const event = await last("grant.created");
    expect(await told(event)).toEqual({ guestView: "shared" });
    const [row] = await db.select().from(notifications).where(eq(notifications.eventId, event));
    expect(row).toMatchObject({ taskId: world.work.tasks.nomina.id, projectId: null });
  });
});

test("notifications.no-leak-to-guest: solo a quien puede leer la tarea al procesar el evento", async () => {
  const { nomina } = world.work.tasks;
  const { guestEdit, guestView, guestComment, outsider, member: memberId } = world.people;
  // Observar no da acceso: ni en un proyecto sin grant ni desde otro workspace.
  await db.insert(taskWatchers).values(
    [guestEdit, guestView, guestComment, outsider, memberId].flatMap((userId) => [
      { taskId: nomina.id, userId },
      { taskId: portada(), userId },
    ]),
  );
  await createComment(db, { actor: as("owner"), taskId: nomina.id, bodyMd: "@guest_edit" });
  expect(await told(await last("comment.created"))).toEqual({ member: "comment" });

  // Con acceso al ocurrir y sin él al procesar: se le quitó el grant, o dejó de ser miembro.
  await comment("owner", "Hola, @guest_comment y @member");
  const event = await last("comment.created");
  await db.delete(grants).where(eq(grants.userId, guestComment));
  await db
    .delete(member)
    .where(and(eq(member.organizationId, world.workspaces.foc), eq(member.userId, memberId)));
  expect(await told(event)).toEqual({ guestView: "comment", guestEdit: "comment" });

  // Una mención es de quien puede comentar: quien ya solo mira se entera como los demás que observan.
  await comment("owner", "Hola, @guest_edit");
  await db.update(grants).set({ level: "view" }).where(eq(grants.userId, guestEdit));
  expect(await told(await last("comment.created"))).toEqual({
    guestView: "comment",
    guestEdit: "comment",
  });

  // En la papelera no avisa a nadie (PRD §8).
  await comment("owner", "Otro");
  await trashTask(db, { actor: as("owner"), taskId: portada() });
  expect(await told(await last("comment.created"))).toEqual({});
  const [leaked] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(eq(notifications.userId, outsider));
  expect(leaked!.n).toBe(0);
});

test("notifications.rules-never-notify-actor: ni al mencionarse, asignarse o responderse", async () => {
  const { member: me } = world.people;
  const { commentId } = await comment("member", "Hola, @member");
  expect(await told(await last("comment.created"))).toEqual({});
  await comment("member", "Me respondo", commentId);
  expect(await told(await last("comment.created"))).toEqual({});
  await setAssignees(db, { actor: as("member"), taskId: portada(), userIds: [me] });
  expect(await told(await last("task.assignees_changed"))).toEqual({});
  await moveTask(db, {
    // También si actúa con un token.
    actor: {
      via: "token",
      userId: me,
      activeWorkspaceId: world.workspaces.foc,
      scopes: ["read", "write"],
      onlyWorkspaceId: null,
      tokenId: crypto.randomUUID(),
      client: "cli",
    },
    taskId: portada(),
    columnId: world.work.boards.tablero.columns.active,
  });
  expect(await told(await last("task.moved"))).toEqual({});
});

test("un job repetido no avisa dos veces, y cada aviso emite su evento sin decir de qué es", async () => {
  await comment("member", "Hola, @admin");
  const event = await last("comment.created");
  await told(event);
  expect(await told(event)).toEqual({ admin: "mention" });
  const emitted = await db.select().from(events).where(eq(events.type, "notification.created"));
  const [notice] = await db.select().from(notifications);
  expect(emitted).toMatchObject([
    {
      workspaceId: world.workspaces.foc,
      taskId: null,
      projectId: null,
      actorId: null,
      actorClient: "system",
      payload: { userId: world.people.admin, notificationId: notice!.id },
    },
  ]);
  // El del propio aviso no avisa de nada.
  expect(await told(emitted[0]!.id)).toEqual({});
});
