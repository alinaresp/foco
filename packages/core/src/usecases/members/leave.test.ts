// member.leave-workspace: salirse deja lo mismo que si le quitaran, y nadie más que uno se saca.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { expectEmits } from "../../../test/events";
import { createWorld, type World } from "../../../test/fixtures/world";
import { newAccount, session, statusOf, token } from "../../../test/invitations";
import { member } from "../../db/schema/auth";
import { grants } from "../../db/schema/grants";
import { Forbidden, NotFound } from "../../errors";
import { acceptInvitation } from "../invitations/accept";
import { createInvitation } from "../invitations/create";
import { transferOwnership } from "../workspaces/transfer-ownership";
import { workspaceActivity } from "../activity/workspace";
import { leaveWorkspace } from "./leave";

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

const workspaceId = () => world.workspaces.foc;
const belongs = async (userId: string) =>
  (await conn().$count(
    member,
    and(eq(member.organizationId, workspaceId()), eq(member.userId, userId)),
  )) === 1;
const leave = (userId: string) =>
  leaveWorkspace(conn(), { actor: session(userId), workspaceId: workspaceId() });

describe("member.leave-workspace", () => {
  test("admin, member y guest salen; al guest se le borran sus grants, y los de los demás siguen", async () => {
    const others = await conn().$count(grants);
    for (const who of ["admin", "member", "guestEdit"] as const) {
      const userId = world.people[who];
      await expectEmits(
        conn(),
        leaveWorkspace,
        { actor: session(userId), workspaceId: workspaceId() },
        ["member.removed"],
      );
      expect(await belongs(userId)).toBe(false);
      // Ya fuera, el workspace no existe.
      await expect(leave(userId)).rejects.toBeInstanceOf(NotFound);
    }
    expect(await conn().$count(grants, eq(grants.userId, world.people.guestEdit))).toBe(0);
    expect(await conn().$count(grants)).toBe(others - 1);
  });

  test("un guest al que ya no se le comparte nada también puede salir", async () => {
    await conn().delete(grants).where(eq(grants.userId, world.people.guestView));
    await leave(world.people.guestView);
    expect(await belongs(world.people.guestView)).toBe(false);
  });

  test("el owner no, hasta que transfiere la propiedad", async () => {
    const { owner, admin } = world.people;
    await expect(leave(owner)).rejects.toBeInstanceOf(Forbidden);
    expect(await belongs(owner)).toBe(true);
    await transferOwnership(conn(), {
      actor: session(owner),
      workspaceId: workspaceId(),
      toUserId: admin,
      confirmKey: "FOC",
    });
    await leave(owner);
    await expect(leave(admin)).rejects.toBeInstanceOf(Forbidden);
    expect([await belongs(owner), await belongs(admin)]).toEqual([false, true]);
  });

  test("ni con un token ni desde fuera", async () => {
    await expect(
      leaveWorkspace(conn(), { actor: token(world.people.member), workspaceId: workspaceId() }),
    ).rejects.toBeInstanceOf(Forbidden);
    expect(await belongs(world.people.member)).toBe(true);
    await expect(leave(world.people.outsider)).rejects.toBeInstanceOf(NotFound);
    await expect(
      leaveWorkspace(conn(), {
        actor: session(world.people.member),
        workspaceId: "0190a000-0000-7000-8000-00000000beef",
      }),
    ).rejects.toBeInstanceOf(NotFound);
  });

  test("ningún enlace anterior deshace la salida: ni el suyo ni el que mandó a otro email suyo", async () => {
    const admin = await newAccount(conn(), "admin_que_sale");
    const spare = await newAccount(conn(), "su_otro_email");
    await conn()
      .insert(member)
      .values({ organizationId: workspaceId(), userId: admin.id, role: "admin" });
    const sent = await createInvitation(conn(), {
      actor: session(admin.id),
      workspaceId: workspaceId(),
      email: spare.email,
      role: "admin",
    });
    if (sent.outcome !== "invited") throw new Error("se esperaba una invitación");
    await expectEmits(
      conn(),
      leaveWorkspace,
      { actor: session(admin.id), workspaceId: workspaceId() },
      ["invitation.canceled", "member.removed"],
    );
    expect(await statusOf(conn(), sent.invitationId)).toBe("canceled");
    await expect(
      acceptInvitation(conn(), { actor: session(spare.id), invitationId: sent.invitationId }),
    ).rejects.toBeInstanceOf(NotFound);
  });

  test("la actividad dice que salió, no que quitó a alguien", async () => {
    await leave(world.people.member);
    const { entries } = await workspaceActivity(conn(), {
      actor: session(world.people.owner),
      workspaceId: workspaceId(),
    });
    expect(entries[0]).toMatchObject({ kind: "member.left", actorName: "member", details: [] });
  });
});
