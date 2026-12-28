import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { addField, addFieldValue } from "../../../test/fields";
import { createWorld, SPARE_RESOURCES, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { customFieldValues } from "../../db/schema/fields";
import { projects } from "../../db/schema/work";
import { Conflict, Forbidden, Invalid, NotFound } from "../../errors";
import { listFields } from "./list";
import { updateField } from "./update";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const optionsOf = async (fieldId: string) => {
  const actor = session(world.people.owner);
  const { fields } = await listFields(db, { actor, projectId: world.resources.project });
  return fields.find((field) => field.fieldId === fieldId)!.options;
};

test("cambia el nombre y las opciones; quitar una borra ese valor y no los demás", async () => {
  const projectId = world.resources.project;
  const { fieldId, optionIds } = await addField(db, {
    projectId,
    type: "select",
    options: ["Uno", "Dos", "Tres"],
  });
  const [one, two, three] = optionIds as [string, string, string];
  const { portada, anuncio } = world.work.tasks;
  await addFieldValue(db, { taskId: portada.id, fieldId, value: one });
  await addFieldValue(db, { taskId: anuncio.id, fieldId, value: two });
  await expectEmits(
    db,
    updateField,
    {
      actor: session(world.people.admin),
      fieldId,
      name: "Fase",
      addOptions: ["Cuatro"],
      renameOptions: [{ optionId: three, name: "Final" }],
      removeOptions: [{ optionId: one, name: "Uno" }],
    },
    ["field.updated"],
  );
  expect(await optionsOf(fieldId)).toEqual([
    { optionId: two, name: "Dos" },
    { optionId: three, name: "Final" },
    { optionId: expect.any(String), name: "Cuatro" },
  ]);
  const left = await db
    .select({ taskId: customFieldValues.taskId })
    .from(customFieldValues)
    .where(eq(customFieldValues.fieldId, fieldId));
  expect(left).toEqual([{ taskId: anuncio.id }]);
});

test("guardar lo mismo no cambia nada ni emite", async () => {
  const { fieldId, optionIds } = await addField(db, {
    projectId: world.resources.project,
    name: "Igual",
    type: "select",
    options: ["Uno"],
  });
  const before = await eventState(db);
  const actor = session(world.people.owner);
  const same = [{ optionId: optionIds[0]!, name: "Uno" }];
  expect(await updateField(db, { actor, fieldId, name: "Igual", renameOptions: same })).toEqual({
    changed: false,
  });
  expect(await eventState(db)).toEqual(before);
});

test("solo owner y admin; sin acceso, 404; en un proyecto archivado, conflicto", async () => {
  const { fieldId } = await addField(db, { projectId: world.resources.project });
  for (const actor of [
    session(world.people.member),
    session(world.people.guestEdit),
    token(world.people.owner),
  ]) {
    await expect(updateField(db, { actor, fieldId, name: "X" })).rejects.toBeInstanceOf(Forbidden);
  }
  const theirs = await addField(db, { projectId: SPARE_RESOURCES.otrProject });
  const owner = session(world.people.owner);
  for (const id of [theirs.fieldId, crypto.randomUUID(), "nada"]) {
    await expect(updateField(db, { actor: owner, fieldId: id, name: "X" })).rejects.toBeInstanceOf(
      NotFound,
    );
  }
  const spare = await addField(db, { projectId: SPARE_RESOURCES.focProject });
  const archived = (at: string | null) =>
    db.update(projects).set({ archivedAt: at }).where(eq(projects.id, SPARE_RESOURCES.focProject));
  await archived("2026-12-01T00:00:00Z");
  await expect(
    updateField(db, { actor: owner, fieldId: spare.fieldId, name: "X" }),
  ).rejects.toMatchObject({ reason: "project_archived" });
  await archived(null);
});

test("fields.type-tampering: opciones que no valen, inventadas o en un campo que no es una lista", async () => {
  const projectId = world.resources.project;
  const actor = session(world.people.owner);
  const text = await addField(db, { projectId, name: "Texto" });
  const list = await addField(db, { projectId, type: "select", options: ["Uno", "Dos"] });
  const other = await addField(db, { projectId, type: "select", options: ["Suya"] });
  const [one] = list.optionIds as [string];
  const before = await eventState(db);
  for (const [fieldId, changes, error, reason] of [
    [text.fieldId, { addOptions: ["Uno"] }, Invalid, "options_not_allowed"],
    [list.fieldId, { addOptions: ["dos"] }, Conflict, "option_exists"],
    [list.fieldId, { addOptions: [""] }, Invalid, "option_invalid"],
    [
      list.fieldId,
      {
        removeOptions: list.optionIds.map((optionId, i) => ({
          optionId,
          name: ["Uno", "Dos"][i]!,
        })),
      },
      Invalid,
      "options_required",
    ],
    // Con otro nombre ya no es la que se confirmó.
    [
      list.fieldId,
      { removeOptions: [{ optionId: list.optionIds[0]!, name: "Una" }] },
      Conflict,
      "field_renamed",
    ],
    [list.fieldId, { name: "texto" }, Conflict, "field_exists"],
  ] as const) {
    const attempt = updateField(db, { actor, fieldId, ...structuredClone(changes) } as never);
    await expect(attempt).rejects.toBeInstanceOf(error);
    await expect(attempt).rejects.toMatchObject({ reason });
  }
  for (const optionId of [other.optionIds[0]!, crypto.randomUUID()]) {
    for (const changes of [
      { removeOptions: [{ optionId, name: "X" }] },
      { renameOptions: [{ optionId, name: "X" }] },
    ]) {
      await expect(
        updateField(db, { actor, fieldId: list.fieldId, ...changes }),
      ).rejects.toBeInstanceOf(NotFound);
    }
  }
  expect(await optionsOf(list.fieldId)).toMatchObject([{ optionId: one }, { name: "Dos" }]);
  expect(await eventState(db)).toEqual(before);
});
