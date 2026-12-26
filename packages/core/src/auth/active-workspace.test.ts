// Cambio del workspace activo (D38): solo a un workspace del que se es miembro, solo en la propia
// sesión y, si se pide, solo si el activo sigue siendo el que se vio. Un fallo no toca el activo.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../test/db";
import { createWorld, type World } from "../../test/fixtures/world";
import { session } from "../db/schema/auth";
import { Conflict, NotFound } from "../errors";
import { activeWorkspaceOf, setActiveWorkspace } from "./active-workspace";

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

async function sessionOf(userId: string, active: string | null = null) {
  const [row] = await conn()
    .insert(session)
    .values({
      userId,
      token: crypto.randomUUID(),
      expiresAt: sql`now() + interval '1 day'`,
      activeOrganizationId: active,
    })
    .returning({ id: session.id });
  return row!.id;
}

describe("setActiveWorkspace", () => {
  test("a un workspace suyo: lo fija; `null` lo quita", async () => {
    const sessionId = await sessionOf(world.people.member);
    const set = (workspaceId: string | null) =>
      setActiveWorkspace(conn(), { sessionId, userId: world.people.member, workspaceId });
    expect(await set(world.workspaces.foc)).toEqual({ activeWorkspaceId: world.workspaces.foc });
    expect(await activeWorkspaceOf(conn(), sessionId)).toBe(world.workspaces.foc);
    expect(await set(null)).toEqual({ activeWorkspaceId: null });
    expect(await activeWorkspaceOf(conn(), sessionId)).toBeNull();
  });

  test("a uno ajeno, inexistente o mal formado: NotFound y el activo no cambia", async () => {
    const sessionId = await sessionOf(world.people.member, world.workspaces.foc);
    for (const workspaceId of [
      world.workspaces.otr,
      "0190a000-0000-7000-8000-000000000000",
      "no-es-un-uuid",
      "",
    ]) {
      await expect(
        setActiveWorkspace(conn(), { sessionId, userId: world.people.member, workspaceId }),
      ).rejects.toBeInstanceOf(NotFound);
    }
    expect(await activeWorkspaceOf(conn(), sessionId)).toBe(world.workspaces.foc);
  });

  test("web.switch-workspace-order: con varios esperados, vale cualquiera de ellos y ningún otro", async () => {
    const { foc, otr } = world.workspaces;
    const { member: userId } = world.people;
    const set = async (active: string | null, expected: (string | null)[]) => {
      const sessionId = await sessionOf(userId, active);
      await setActiveWorkspace(conn(), { sessionId, userId, workspaceId: foc, expected }).catch(
        (error: unknown) => expect(error).toBeInstanceOf(Conflict),
      );
      return activeWorkspaceOf(conn(), sessionId);
    };
    const other = crypto.randomUUID();
    expect(await set(otr, [other, otr])).toBe(foc);
    expect(await set(null, [other, null])).toBe(foc);
    expect(await set(otr, [otr.toUpperCase()])).toBe(foc);
    for (const expected of [[other], [null], ["no-es-un-uuid"], []]) {
      expect(await set(otr, expected)).toBe(otr);
    }
    expect(await set(null, [other])).toBeNull();
  });

  test("la sesión de otra persona: NotFound, sin tocarla", async () => {
    const theirs = await sessionOf(world.people.admin, world.workspaces.foc);
    for (const workspaceId of [world.workspaces.foc, null]) {
      await expect(
        setActiveWorkspace(conn(), {
          sessionId: theirs,
          userId: world.people.member,
          workspaceId,
        }),
      ).rejects.toBeInstanceOf(NotFound);
    }
    expect(await activeWorkspaceOf(conn(), theirs)).toBe(world.workspaces.foc);
  });

  test("con `expected`: solo si el activo sigue siendo el visto; si no, Conflict sin escribir", async () => {
    const sessionId = await sessionOf(world.people.outsider, world.workspaces.otr);
    // El outsider también es de Foco para este test.
    await conn().execute(
      sql`INSERT INTO member (organization_id, user_id, role)
          VALUES (${world.workspaces.foc}, ${world.people.outsider}, 'member')`,
    );
    const set = (workspaceId: string | null, expected: string | null) =>
      setActiveWorkspace(conn(), {
        sessionId,
        userId: world.people.outsider,
        workspaceId,
        expected,
      });
    await expect(set(world.workspaces.foc, null)).rejects.toBeInstanceOf(Conflict);
    expect(await activeWorkspaceOf(conn(), sessionId)).toBe(world.workspaces.otr);
    expect(await set(world.workspaces.foc, world.workspaces.otr)).toEqual({
      activeWorkspaceId: world.workspaces.foc,
    });
    // `expected: null` vale para «sin activo».
    await conn()
      .update(session)
      .set({ activeOrganizationId: null })
      .where(eq(session.id, sessionId));
    expect(await set(world.workspaces.otr, null)).toEqual({
      activeWorkspaceId: world.workspaces.otr,
    });
  });

  test("activeWorkspaceOf de una sesión que no existe o de un id mal formado: null", async () => {
    expect(await activeWorkspaceOf(conn(), "0190a000-0000-7000-8000-000000000000")).toBeNull();
    expect(await activeWorkspaceOf(conn(), "x")).toBeNull();
  });
});
