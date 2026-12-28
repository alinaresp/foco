// Quitar una opción mientras alguien la elige (Postgres real): gane quien gane, ninguna tarea se queda
// con una opción que ya no existe.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { addField } from "../../../test/fields";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { createPgTestDb, waitForBackend } from "../../../test/pg";
import { customFieldValues } from "../../db/schema/fields";
import { setField } from "./set";
import { updateField } from "./update";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
let world: World;
beforeAll(async () => {
  db = await createPgTestDb({ max: 6 });
  world = await createWorld(db);
  // Una pausa en cada escritura: la segunda llega siempre con la primera a medias.
  await db.execute(sql`CREATE FUNCTION test_slow_field() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$`);
  await db.execute(sql`CREATE TRIGGER test_slow_field BEFORE UPDATE ON custom_field_defs
    FOR EACH ROW EXECUTE FUNCTION test_slow_field()`);
  await db.execute(sql`CREATE TRIGGER test_slow_field BEFORE INSERT ON custom_field_values
    FOR EACH ROW EXECUTE FUNCTION test_slow_field()`);
});
afterAll(() => db.close());

test("race.option-removed-while-chosen: nadie se queda con una opción borrada", async () => {
  const projectId = world.resources.project;
  const actor = session(world.people.owner);
  for (const first of ["quita", "elige"] as const) {
    const { fieldId, optionIds } = await addField(db, {
      projectId,
      type: "select",
      options: ["Uno", "Dos"],
    });
    const value = optionIds[0]!;
    const remove = () =>
      updateField(db, { actor, fieldId, removeOptions: [{ optionId: value, name: "Uno" }] });
    const choose = () =>
      setField(db, { actor, taskId: world.work.tasks.portada.id, fieldId, value });
    const one = first === "quita" ? remove() : choose();
    await waitForBackend(db, "PgSleep");
    const two = first === "quita" ? choose() : remove();
    const results = await Promise.allSettled([one, two]);
    expect(results.map((result) => result.status)).toEqual([
      "fulfilled",
      first === "quita" ? "rejected" : "fulfilled",
    ]);
    if (first === "quita") {
      expect(results[1]).toMatchObject({ reason: { reason: "field_value_invalid" } });
    }
    expect(
      await db.select().from(customFieldValues).where(eq(customFieldValues.fieldId, fieldId)),
    ).toEqual([]);
  }
});
