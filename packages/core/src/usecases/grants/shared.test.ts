// «Compartido conmigo» (FLUJO §16): lo de cada guest y nada más.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { grants } from "../../db/schema/grants";
import { Forbidden } from "../../errors";
import { removeMember } from "../members/remove";
import { archiveProject } from "../projects/archive";
import { trashTask } from "../tasks/trash";
import { revokeGrant } from "./revoke";
import { listShared } from "./shared";

let db: TestDb | undefined;
let world: World;
const conn = () => db!;
beforeEach(async () => {
  await db?.close();
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(async () => {
  await db?.close();
});

const shared = (userId: string) => listShared(conn(), { actor: session(userId) });
const give = (
  userId: string,
  resourceType: "project" | "task",
  resourceId: string,
  level: string,
) =>
  conn().insert(grants).values({
    userId,
    workspaceId: world.workspaces.foc,
    resourceType,
    resourceId,
    level,
    grantedBy: world.people.owner,
  });

describe("compartido conmigo", () => {
  test("cada guest ve sus proyectos y tareas; el equipo y quien es de fuera, nada", async () => {
    const byProject = await shared(world.people.guestView);
    expect(byProject.projects.map(({ projectId, level }) => [projectId, level])).toEqual([
      [world.resources.project, "view"],
    ]);
    expect(byProject.tasks).toEqual([]);
    const byTask = await shared(world.people.guestComment);
    expect(byTask.projects).toEqual([]);
    expect(byTask.tasks.map(({ taskId, level }) => [taskId, level])).toEqual([
      [world.resources.task, "comment"],
    ]);
    expect(byTask.tasks[0]!.key).toMatch(/^FOC-\d+$/);
    // Ni el nombre del proyecto de una tarea que llega sola.
    expect(Object.keys(byTask.tasks[0]!).sort()).toEqual([
      "archived",
      "key",
      "level",
      "taskId",
      "title",
      "workspace",
    ]);
    for (const who of ["owner", "admin", "member", "outsider"] as const) {
      expect(await shared(world.people[who])).toEqual({ projects: [], tasks: [], workspaces: [] });
    }
  });

  test("can.guest-grants-accumulate: el nivel de una tarea es el mayor de los que le llegan", async () => {
    await give(world.people.guestEdit, "task", world.resources.task, "view");
    expect((await shared(world.people.guestEdit)).tasks[0]!.level).toBe("edit");
    // Y por su tarea padre.
    await give(world.people.guestComment, "task", world.work.tasks.boceto.id, "view");
    expect((await shared(world.people.guestComment)).tasks.map((task) => task.level)).toEqual([
      "comment",
      "comment",
    ]);
  });

  test("lo archivado sale y lo dice", async () => {
    const actor = session(world.people.owner);
    await give(world.people.guestView, "task", world.resources.task, "view");
    await archiveProject(conn(), { actor, projectId: world.resources.project });
    const archived = await shared(world.people.guestView);
    expect([archived.projects[0]!.archived, archived.tasks[0]!.archived]).toEqual([true, true]);
  });

  test("trash.hidden-everywhere: tras enviar a la papelera, revocar o quitar a la persona, ya no está", async () => {
    const actor = session(world.people.owner);
    await trashTask(conn(), { actor, taskId: world.resources.task });
    expect((await shared(world.people.guestComment)).tasks).toEqual([]);
    const project = { resourceType: "project", resourceId: world.resources.project };
    await revokeGrant(conn(), { actor, ...project, userId: world.people.guestView });
    expect((await shared(world.people.guestView)).projects).toEqual([]);
    await removeMember(conn(), {
      actor,
      workspaceId: world.workspaces.foc,
      userId: world.people.guestEdit,
    });
    expect((await shared(world.people.guestEdit)).projects).toEqual([]);
  });

  test("member.leave-workspace: dice en qué workspaces es guest, también sin nada compartido", async () => {
    await conn().delete(grants).where(eq(grants.userId, world.people.guestView));
    expect(await shared(world.people.guestView)).toEqual({
      projects: [],
      tasks: [],
      workspaces: [{ workspaceId: world.workspaces.foc, name: "Foco", key: "FOC" }],
    });
  });

  test("solo con sesión", async () => {
    for (const actor of [token(world.people.guestView), { via: "system" as const }]) {
      await expect(listShared(conn(), { actor })).rejects.toBeInstanceOf(Forbidden);
    }
  });
});
