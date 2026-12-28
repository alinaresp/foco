import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { eventState, expectEmits } from "../../../test/events";
import { createWorld, SPARE_RESOURCES, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { addProject } from "../../../test/work";
import { Conflict, Forbidden, Invalid, NotFound } from "../../errors";
import type { FieldType } from "../../schemas/field";
import { createField } from "./create";
import { listFields } from "./list";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("el admin define uno de cada tipo, y salen en ese orden", async () => {
  const actor = session(world.people.admin);
  const projectId = await addProject(db, { workspaceId: world.workspaces.foc });
  await expectEmits(db, createField, { actor, projectId, name: " Cliente ", type: "text" }, [
    "field.created",
  ]);
  await createField(db, { actor, projectId, name: "Coste", type: "number" });
  await createField(db, { actor, projectId, name: "Entrega", type: "date" });
  await createField(db, { actor, projectId, name: "Revisado", type: "checkbox" });
  await createField(db, {
    actor,
    projectId,
    name: "Fase",
    type: "select",
    options: ["Uno", "Dos"],
  });
  const { fields, allowed } = await listFields(db, { actor, projectId });
  expect(fields.map(({ name, type, options }) => [name, type, options.map((o) => o.name)])).toEqual(
    [
      ["Cliente", "text", []],
      ["Coste", "number", []],
      ["Entrega", "date", []],
      ["Revisado", "checkbox", []],
      ["Fase", "select", ["Uno", "Dos"]],
    ],
  );
  expect(allowed).toEqual({ manage: true });
});

test("solo owner y admin, y nunca con un token; en un proyecto ajeno o sin acceso, 404", async () => {
  const before = await eventState(db);
  const field = { name: "Cliente", type: "text" as const };
  const { project: projectId } = world.resources;
  for (const actor of [
    session(world.people.member),
    session(world.people.guestEdit),
    token(world.people.owner),
  ]) {
    await expect(createField(db, { actor, projectId, ...field })).rejects.toBeInstanceOf(Forbidden);
  }
  const owner = session(world.people.owner);
  for (const [actor, id] of [
    [owner, SPARE_RESOURCES.otrProject],
    [owner, "no-es-un-id"],
    [session(world.people.guestEdit), SPARE_RESOURCES.focProject],
    [session(world.people.outsider), projectId],
  ] as const) {
    await expect(createField(db, { actor, projectId: id, ...field })).rejects.toBeInstanceOf(
      NotFound,
    );
  }
  expect(await eventState(db)).toEqual(before);
});

test("fields.type-tampering: nombre, tipo y opciones que no valen no crean nada", async () => {
  const actor = session(world.people.owner);
  const projectId = await addProject(db, { workspaceId: world.workspaces.foc });
  await createField(db, { actor, projectId, name: "Cliente", type: "text" });
  const before = await eventState(db);
  const many = (n: number) => Array.from({ length: n }, (_, i) => `Opción ${i}`);
  for (const [name, type, options, error, reason] of [
    ["", "text", undefined, Invalid, "name_invalid"],
    ["a".repeat(41), "text", undefined, Invalid, "name_invalid"],
    ["\u202Eetneilc", "text", undefined, Invalid, "name_invalid"],
    ["Otro", "formula", undefined, Invalid, "field_type_invalid"],
    ["Otro", "text", ["Uno"], Invalid, "options_not_allowed"],
    ["Otro", "select", undefined, Invalid, "options_required"],
    ["Otro", "select", ["Uno", " "], Invalid, "option_invalid"],
    ["Otro", "select", ["Uno", "uno"], Conflict, "option_exists"],
    ["Otro", "select", many(51), Conflict, "options_limit"],
    ["cliente", "number", undefined, Conflict, "field_exists"],
  ] as const) {
    const attempt = createField(db, {
      actor,
      projectId,
      name,
      type: type as FieldType,
      ...(options === undefined ? {} : { options: [...options] }),
    });
    await expect(attempt).rejects.toBeInstanceOf(error);
    await expect(attempt).rejects.toMatchObject({ reason });
  }
  expect(await eventState(db)).toEqual(before);
});

test("hasta 50 por proyecto", async () => {
  const actor = session(world.people.owner);
  const projectId = await addProject(db, { workspaceId: world.workspaces.foc });
  for (let i = 0; i < 50; i += 1) {
    await createField(db, { actor, projectId, name: `Campo ${i}`, type: "text" });
  }
  await expect(
    createField(db, { actor, projectId, name: "Uno más", type: "text" }),
  ).rejects.toMatchObject({ reason: "fields_limit" });
});
