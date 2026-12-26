import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { NotFound } from "../../errors";
import { taskPeople } from "./people";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

test("can.guest-people-list-limited: solo quien accede a esa tarea, sin emails, y lo ajeno no existe", async () => {
  const { portada, texto, boceto, factura } = world.work.tasks;
  const actor = session(world.people.guestComment);
  const team = ["admin", "member", "owner"];
  const shared = [
    ["admin", true],
    ["guest_comment", true],
    ["guest_edit", true],
    // Lee la tarea y se le puede asignar, pero sin `comment` no se le menciona.
    ["guest_view", false],
    ["member", true],
    ["owner", true],
  ];
  // Por el grant de la tarea, también en su subtarea.
  for (const { id } of [portada, boceto]) {
    const people = await taskPeople(db, { actor, taskId: id });
    expect(people.map(({ handle, mentionable }) => [handle, mentionable])).toEqual(shared);
    expect(Object.keys(people[0]!).toSorted()).toEqual(
      ["handle", "image", "mentionable", "name", "userId"].toSorted(),
    );
    expect(JSON.stringify(people)).not.toContain("@foco.test");
  }
  // La otra tarea del tablero no es suya: ni existe, ni su grant lo pone entre sus personas.
  for (const taskId of [texto.id, factura.id, crypto.randomUUID()]) {
    await expect(taskPeople(db, { actor, taskId })).rejects.toBeInstanceOf(NotFound);
  }
  const other = await taskPeople(db, {
    actor: session(world.people.guestView),
    taskId: texto.id,
  });
  expect(other.map(({ handle }) => handle).toSorted()).toEqual(
    [...team, "guest_edit", "guest_view"].toSorted(),
  );
});
