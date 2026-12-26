// Quién tiene acceso a un proyecto o una tarea (PRD §6.4, FLUJO §17).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { refusedOnProject } from "../../../test/access";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { NotFound } from "../../errors";
import { createInvitation } from "../invitations/create";
import { archiveProject } from "../projects/archive";
import { restoreTask } from "../tasks/restore";
import { trashTask } from "../tasks/trash";
import { listAccess } from "./list";
import { revokeGrant } from "./revoke";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(async () => {
  await db.close();
});

const project = () => ({ resourceType: "project", resourceId: world.resources.project });
const task = () => ({ resourceType: "task", resourceId: world.resources.task });
const owner = () => session(world.people.owner);

describe("listar los accesos", () => {
  test("owner y admin ven a los guests del recurso, con su nivel", async () => {
    for (const actor of [owner(), session(world.people.admin)]) {
      const list = await listAccess(db, { actor, ...project() });
      expect(list.workspaceId).toBe(world.workspaces.foc);
      expect(list.people.map(({ handle, level, via }) => [handle, level, via])).toEqual([
        ["guest_edit", "edit", "direct"],
        ["guest_view", "view", "direct"],
      ]);
      expect(list.people[0]!.email).toBe("guest_edit@foco.test");
    }
  });

  test("en una tarea dice también quién llega por su proyecto o por su tarea padre", async () => {
    const own = await listAccess(db, { actor: owner(), ...task() });
    expect(own.people.map(({ handle, via }) => [handle, via])).toEqual([
      ["guest_comment", "direct"],
      ["guest_edit", "project"],
      ["guest_view", "project"],
    ]);
    const child = await listAccess(db, {
      actor: owner(),
      resourceType: "task",
      resourceId: world.work.tasks.boceto.id,
    });
    expect(child.people.map(({ handle, via }) => [handle, via])).toEqual([
      ["guest_comment", "parent"],
      ["guest_edit", "project"],
      ["guest_view", "project"],
    ]);
  });

  test("solo las invitaciones pendientes a ese recurso", async () => {
    const invited = await createInvitation(db, {
      actor: owner(),
      workspaceId: world.workspaces.foc,
      email: "pendiente@foco.test",
      role: "guest",
      grant: { ...task(), level: "comment" },
    });
    if (invited.outcome !== "invited") throw new Error("invited");
    const list = await listAccess(db, { actor: owner(), ...task() });
    expect(list.invitations).toEqual([
      expect.objectContaining({
        invitationId: invited.invitationId,
        email: "pendiente@foco.test",
        level: "comment",
        expired: false,
      }),
    ]);
    expect((await listAccess(db, { actor: owner(), ...project() })).invitations).toEqual([]);
  });

  test("a lo archivado o en la papelera no se da acceso, aunque se vea quién lo tiene", async () => {
    const own = await createTestDb();
    try {
      const other = await createWorld(own);
      const actor = session(other.people.owner);
      const on = {
        project: { resourceType: "project", resourceId: other.resources.project },
        task: { resourceType: "task", resourceId: other.resources.task },
      };
      const share = (target: { resourceType: string; resourceId: string }) =>
        createInvitation(own, {
          actor,
          workspaceId: other.workspaces.foc,
          // Ya es guest: sin el rechazo, el acceso se daría al instante.
          email: "guest_view@foco.test",
          role: "guest",
          grant: { ...target, level: "edit" },
        });
      expect((await listAccess(own, { actor, ...on.task })).open).toBe(true);
      const { trashedAt } = await trashTask(own, { actor, taskId: other.resources.task });
      await expect(share(on.task)).rejects.toMatchObject({ reason: "task_trashed" });
      // En la papelera tampoco se ve ni se revoca.
      const trashed = { actor, ...on.task };
      await expect(listAccess(own, trashed)).rejects.toMatchObject({ reason: "task_trashed" });
      const userId = other.people.guestComment;
      await expect(revokeGrant(own, { ...trashed, userId })).rejects.toMatchObject({
        reason: "task_trashed",
      });
      await restoreTask(own, { actor, taskId: other.resources.task, trashedAt: trashedAt! });

      await archiveProject(own, { actor, projectId: other.resources.project });
      for (const target of [on.task, on.project]) {
        await expect(share(target)).rejects.toMatchObject({ reason: "project_archived" });
        const list = await listAccess(own, { actor, ...target });
        expect(list.open).toBe(false);
        expect(list.people.find((one) => one.handle === "guest_view")?.level).toBe("view");
      }
    } finally {
      await own.close();
    }
  });

  test("nadie más: Forbidden si ve el recurso, NotFound si no", async () => {
    for (const [actor, failure] of refusedOnProject(world)) {
      await expect(listAccess(db, { actor, ...project() })).rejects.toBeInstanceOf(failure);
    }
    for (const bad of [
      { resourceType: "project", resourceId: world.spare.otrProject },
      { resourceType: "task", resourceId: world.resources.project },
      { resourceType: "task", resourceId: "no-es-uuid" },
      { resourceType: "workspace", resourceId: world.workspaces.foc },
    ]) {
      await expect(listAccess(db, { actor: owner(), ...bad })).rejects.toBeInstanceOf(NotFound);
    }
  });
});
