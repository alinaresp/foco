// notifications.email: qué se manda por un aviso, decidido al enviarlo.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { notify } from "../../../test/notifications";
import { member } from "../../db/schema/auth";
import { grants } from "../../db/schema/grants";
import { notificationPrefs, notifications } from "../../db/schema/notifications";
import { NOTIFICATION_KINDS } from "../../notifications/values";
import { createComment } from "../comments/create";
import { deleteComment } from "../comments/delete";
import { createInvitation } from "../invitations/create";
import { moveTask } from "../tasks/move";
import { setAssignees } from "../tasks/set-assignees";
import { trashTask } from "../tasks/trash";
import { setWatching } from "../tasks/watch";
import { notificationEmail } from "./email";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  await db.execute(sql`SET session_replication_role = replica`);
  await db.execute(sql`TRUNCATE organization, "user" CASCADE`);
  await db.execute(sql`SET session_replication_role = DEFAULT`);
  world = await createWorld(db);
});
afterAll(() => db.close());

const as = (who: WorldPerson) => session(world.people[who]);
const portada = () => world.work.tasks.portada.id;
const email = (notificationId: string) => notificationEmail(db, { notificationId });

/** El aviso de una mención a esa persona, escrita por el owner. */
async function mention(who: WorldPerson, handle: string) {
  const { commentId } = await createComment(db, {
    actor: as("owner"),
    taskId: portada(),
    bodyMd: `Secreto para @${handle}`,
  });
  const made = await notify(db, "comment.created");
  return { commentId, notificationId: made.get(world.people[who])! };
}
const wantsAll = (who: WorldPerson) =>
  db
    .insert(notificationPrefs)
    .values(NOTIFICATION_KINDS.map((kind) => ({ userId: world.people[who], kind, email: true })));

test("sin tocar nada, van por email la mención y la asignación; lo demás, no (DP-08)", async () => {
  const { notificationId } = await mention("member", "member");
  expect(await email(notificationId)).toEqual({
    to: "member@foco.test",
    notificationId,
    kind: "mention",
    actorName: "owner",
    client: "web",
    resource: { type: "task", key: "FOC-1", title: "Portada" },
    columnName: null,
  });
  // Sin nada de lo que dice el comentario: se lee en Foco.
  expect(JSON.stringify(await email(notificationId))).not.toContain("Secreto");

  await setAssignees(db, {
    actor: as("owner"),
    taskId: portada(),
    userIds: [world.people.member],
  });
  const assigned = await notify(db, "task.assignees_changed");
  expect(await email(assigned.get(world.people.member)!)).toMatchObject({ kind: "assignment" });

  await setWatching(db, { actor: as("admin"), taskId: portada(), watching: true });
  await moveTask(db, {
    actor: as("owner"),
    taskId: portada(),
    columnId: world.work.boards.tablero.columns.active,
  });
  const moved = await notify(db, "task.moved");
  expect(await email(moved.get(world.people.admin)!)).toBeNull();
  await wantsAll("admin");
  const sent = await email(moved.get(world.people.admin)!);
  expect(sent).toMatchObject({ kind: "task_moved", to: "admin@foco.test" });
  expect(sent!.columnName).toBeString();
});

test("se respeta lo que la cuenta eligió, y lo ya leído no se manda", async () => {
  const { notificationId } = await mention("member", "member");
  const other = await mention("admin", "admin");
  await db
    .insert(notificationPrefs)
    .values({ userId: world.people.member, kind: "mention", email: false });
  expect(await email(notificationId)).toBeNull();
  expect(await email(other.notificationId)).not.toBeNull();
  await db
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(eq(notifications.id, other.notificationId));
  expect(await email(other.notificationId)).toBeNull();
  expect(await email(crypto.randomUUID())).toBeNull();
});

test("notifications.access-rechecked-on-send: sin acceso al enviar, no se manda nada", async () => {
  // Un grant revocado.
  const guest = await mention("guestComment", "guest_comment");
  expect(await email(guest.notificationId)).not.toBeNull();
  await db.delete(grants).where(eq(grants.userId, world.people.guestComment));
  expect(await email(guest.notificationId)).toBeNull();

  // Quien ya no es del workspace.
  const gone = await mention("member", "member");
  await db
    .delete(member)
    .where(
      and(eq(member.organizationId, world.workspaces.foc), eq(member.userId, world.people.member)),
    );
  expect(await email(gone.notificationId)).toBeNull();

  // Un comentario borrado con respuestas (queda su hueco) y una tarea en la papelera.
  const replied = await mention("admin", "admin");
  await createComment(db, {
    actor: as("guestEdit"),
    taskId: portada(),
    bodyMd: "Respuesta",
    replyTo: replied.commentId,
  });
  await deleteComment(db, {
    actor: as("owner"),
    taskId: portada(),
    commentId: replied.commentId,
  });
  expect(await email(replied.notificationId)).toBeNull();
  const last = await mention("admin", "admin");
  await trashTask(db, { actor: as("owner"), taskId: portada() });
  expect(await email(last.notificationId)).toBeNull();
});

test("un proyecto compartido, con su enlace; si se revoca antes de enviarlo, nada", async () => {
  const { guestView } = world.people;
  await wantsAll("guestView");
  await createInvitation(db, {
    actor: as("owner"),
    workspaceId: world.workspaces.foc,
    email: "guest_view@foco.test",
    role: "guest",
    grant: { resourceType: "project", resourceId: world.resources.project, level: "edit" },
  });
  const id = (await notify(db, "grant.created")).get(guestView)!;
  expect(await email(id)).toMatchObject({
    kind: "shared",
    resource: { type: "project", name: "Producto", slug: "producto", workspaceSlug: "foco" },
  });
  await db.delete(grants).where(eq(grants.userId, guestView));
  // Otro grant suyo no abre este proyecto.
  await db.insert(grants).values({
    userId: guestView,
    workspaceId: world.workspaces.foc,
    resourceType: "task",
    resourceId: portada(),
    level: "view",
    grantedBy: world.people.owner,
  });
  expect(await email(id)).toBeNull();
});

test("quien solo tiene la tarea no se entera de por qué columnas pasó, solo de en cuál está", async () => {
  const { active, done } = world.work.boards.tablero.columns;
  const move = (columnId: string) =>
    moveTask(db, { actor: as("owner"), taskId: portada(), columnId });
  // guestView, solo la tarea; guestEdit, el proyecto entero.
  await db.delete(grants).where(eq(grants.userId, world.people.guestView));
  await db.insert(grants).values({
    userId: world.people.guestView,
    workspaceId: world.workspaces.foc,
    resourceType: "task",
    resourceId: portada(),
    level: "view",
    grantedBy: world.people.owner,
  });
  for (const who of ["guestView", "guestEdit"] as const) {
    await wantsAll(who);
    await setWatching(db, { actor: as(who), taskId: portada(), watching: true });
  }
  await move(active);
  const moved = await notify(db, "task.moved");
  const columnFor = async (who: WorldPerson) =>
    (await email(moved.get(world.people[who])!))!.columnName;
  expect(await columnFor("guestView")).toBeString();
  await move(done);
  expect(await columnFor("guestView")).toBeNull();
  expect(await columnFor("guestEdit")).toBeString();
});
