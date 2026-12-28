import { afterAll, beforeAll, expect, test } from "bun:test";
import { addField } from "../../../test/fields";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session, token } from "../../../test/invitations";
import { Forbidden, NotFound } from "../../errors";
import { createTag } from "../tags/create";
import { automationOptions } from "./options";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("lo del proyecto y nada de otro", async () => {
  const { people, resources, spare, work, workspaces } = world;
  const actor = session(people.admin);
  const { fieldId } = await addField(db, { projectId: resources.project, name: "Coste" });
  await addField(db, { projectId: spare.focProject, name: "Interno" });
  const { tagId } = await createTag(db, { actor, workspaceId: workspaces.foc, name: "obra" });
  const outsider = session(people.outsider);
  await createTag(db, { actor: outsider, workspaceId: workspaces.otr, name: "ajeno" });

  const options = await automationOptions(db, { actor, projectId: resources.project });
  const { tablero, campana, interno } = work.boards;
  const boardIds = options.boards.map(({ boardId }) => boardId);
  expect(boardIds).toContain(tablero.boardId);
  expect(boardIds).toContain(campana.boardId);
  expect(boardIds).not.toContain(interno.boardId);
  const board = options.boards.find(({ boardId }) => boardId === tablero.boardId)!;
  expect(board.columns.map(({ columnId, category }) => [category, columnId])).toEqual([
    ["not_started", tablero.columns.not_started],
    ["active", tablero.columns.active],
    ["done", tablero.columns.done],
    ["closed", tablero.columns.closed],
  ]);
  expect(options.fields.map((field) => field.fieldId)).toEqual([fieldId]);
  expect(options.tags.map((tag) => tag.tagId)).toContain(tagId);
  expect(options.tags.map(({ name }) => name)).not.toContain("ajeno");
  const readers = options.people.map(({ userId }) => userId);
  expect(readers).toContain(people.member);
  expect(readers).not.toContain(people.outsider);
});

test("solo owner y admin con sesión; un proyecto ajeno no existe", async () => {
  const { people, resources, spare } = world;
  const read = (actor: ReturnType<typeof session>, projectId: string = resources.project) =>
    automationOptions(db, { actor, projectId });
  for (const actor of [session(people.member), session(people.guestEdit), token(people.owner)]) {
    await expect(read(actor)).rejects.toBeInstanceOf(Forbidden);
  }
  await expect(read(session(people.outsider))).rejects.toBeInstanceOf(NotFound);
  await expect(read(session(people.owner), spare.otrProject)).rejects.toBeInstanceOf(NotFound);
  await expect(read(session(people.owner), "x")).rejects.toBeInstanceOf(NotFound);
});
