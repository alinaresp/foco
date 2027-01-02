// Si se puede crear una cuenta sin invitación (DP-39). El alta en sí, en auth/better-auth.test.ts.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { user } from "../../db/schema/auth";
import { signUpOpen } from "./sign-up-open";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.close());

test("solo mientras no hay ninguna cuenta con el email confirmado, y con alguien en la lista", async () => {
  const open = async (signupEmails = ["ana@foco.test"]) =>
    (await signUpOpen(db, { signupEmails })).open;
  expect(await open()).toBe(true);
  expect(await open([])).toBe(false);

  const values = { name: "Bea", email: "bea@foco.test", handle: "bea", emailVerified: false };
  await db.insert(user).values(values);
  expect(await open()).toBe(true);
  // La confirma cualquiera, esté o no en la lista.
  await db.update(user).set({ emailVerified: true }).where(eq(user.handle, "bea"));
  expect(await open()).toBe(false);
});
