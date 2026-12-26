// Revocar el acceso de un guest a un recurso (PRD §6.4, FLUJO §17).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, desc, eq } from "drizzle-orm";
import { refusedOnProject } from "../../../test/access";
import { createTestDb, type TestDb } from "../../../test/db";
import { expectEmits } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { newAccount, session, statusOf } from "../../../test/invitations";
import { member } from "../../db/schema/auth";
import { events } from "../../db/schema/events";
import { grants } from "../../db/schema/grants";
import { NotFound } from "../../errors";
import { acceptInvitation } from "../invitations/accept";
import { createInvitation } from "../invitations/create";
import { getTask } from "../tasks/get";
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

describe("revocar un acceso", () => {
  test("nadie más que owner y admin, y nada cambia", async () => {
    const userId = world.people.guestEdit;
    for (const [actor, failure] of refusedOnProject(world)) {
      await expect(revokeGrant(db, { actor, ...project(), userId })).rejects.toBeInstanceOf(
        failure,
      );
    }
    // El owner de otro workspace, sobre el recurso de este.
    await expect(
      revokeGrant(db, { actor: owner(), ...project(), userId: world.people.outsider }),
    ).rejects.toBeInstanceOf(NotFound);
    expect((await listAccess(db, { actor: owner(), ...project() })).people).toHaveLength(2);
  });

  test("quita solo el de ese recurso; sigue siendo guest y conserva los demás", async () => {
    const guest = world.people.guestEdit;
    await createInvitation(db, {
      actor: owner(),
      workspaceId: world.workspaces.foc,
      email: "guest_edit@foco.test",
      role: "guest",
      grant: { ...task(), level: "view" },
    });
    await expectEmits(db, revokeGrant, { actor: owner(), ...project(), userId: guest }, [
      "grant.revoked",
    ]);
    const left = await db
      .select({ type: grants.resourceType })
      .from(grants)
      .where(eq(grants.userId, guest));
    expect(left).toEqual([{ type: "task" }]);
    const [still] = await db
      .select({ role: member.role })
      .from(member)
      .where(and(eq(member.userId, guest), eq(member.organizationId, world.workspaces.foc)));
    expect(still?.role).toBe("guest");
    // La siguiente lectura ya falla donde dependía de ese grant.
    await getTask(db, { actor: session(guest), taskId: world.resources.task });
    await expect(
      getTask(db, { actor: session(guest), taskId: world.work.tasks.texto.id }),
    ).rejects.toBeInstanceOf(NotFound);
    await expect(
      revokeGrant(db, { actor: owner(), ...project(), userId: guest }),
    ).rejects.toBeInstanceOf(NotFound);
  });

  test("realtime.guest-hears-own-grants: el evento nombra a la cuenta como la base, no como se pidió", async () => {
    const guest = await newAccount(db, "guest");
    const { foc: workspaceId } = world.workspaces;
    await db
      .insert(member)
      .values({ organizationId: workspaceId, userId: guest.id, role: "guest" });
    await db
      .insert(grants)
      .values({ userId: guest.id, workspaceId, ...task(), level: "view", grantedBy: null });
    const { resourceType, resourceId } = task();
    await revokeGrant(db, {
      actor: owner(),
      resourceType,
      resourceId: resourceId.toUpperCase(),
      userId: guest.id.toUpperCase(),
    });
    const [event] = await db.select().from(events).orderBy(desc(events.seq)).limit(1);
    expect(event!.payload).toEqual({ userId: guest.id, ...task() });
  });

  test("un enlace anterior al mismo recurso no devuelve lo revocado", async () => {
    const guest = await newAccount(db, "vuelve");
    const invite = async (grant: { resourceType: string; resourceId: string }) => {
      const made = await createInvitation(db, {
        actor: owner(),
        workspaceId: world.workspaces.foc,
        email: guest.email,
        role: "guest",
        grant: { ...grant, level: "edit" },
      });
      if (made.outcome !== "invited") throw new Error("invited");
      return made.invitationId;
    };
    const toProject = await invite(project());
    const toTask = await invite(task());
    await acceptInvitation(db, { actor: session(guest.id), invitationId: toTask });
    // Aún sin aceptar la del proyecto: revocar la tarea no la toca.
    await expectEmits(db, revokeGrant, { actor: owner(), ...task(), userId: guest.id }, [
      "grant.revoked",
    ]);
    expect(await statusOf(db, toProject)).toBe("pending");
    await db.insert(grants).values({
      userId: guest.id,
      workspaceId: world.workspaces.foc,
      ...project(),
      level: "view",
    });
    await expectEmits(db, revokeGrant, { actor: owner(), ...project(), userId: guest.id }, [
      "grant.revoked",
      "invitation.canceled",
    ]);
    expect(await statusOf(db, toProject)).toBe("canceled");
    await expect(
      acceptInvitation(db, { actor: session(guest.id), invitationId: toProject }),
    ).rejects.toBeInstanceOf(NotFound);
  });
});
