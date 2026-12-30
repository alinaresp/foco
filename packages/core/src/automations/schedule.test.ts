// Reglas por horario y por vencimiento próximo: cuándo les toca, a qué tareas, y una sola vez.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { addAutomation, automationState } from "../../test/automations";
import { createTestDb, type TestDb } from "../../test/db";
import { addField } from "../../test/fields";
import { createWorld, type World } from "../../test/fixtures/world";
import { session } from "../../test/invitations";
import { addTask } from "../../test/work";
import { user } from "../db/schema/auth";
import { automationRuns, automations } from "../db/schema/automations";
import { comments } from "../db/schema/comments";
import { events } from "../db/schema/events";
import { customFieldValues } from "../db/schema/fields";
import { projects, tags, tasks, taskTags } from "../db/schema/work";
import { TASKS_PER_FIRING } from "../schemas/automation";
import { createAutomation } from "../usecases/automations/create";
import { dueAutomations } from "../usecases/automations/due";
import { runAutomation } from "../usecases/automations/run";
import { updateAutomation } from "../usecases/automations/update";
import { addDependency } from "../usecases/dependencies/add";
import { fireAutomation, nextRun, timedAutomations } from "./schedule";

let db: TestDb;
let world: World;
beforeEach(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  await db.delete(tasks);
});
afterEach(() => db.close());

const at = (text: string) => Temporal.Instant.from(text);
const comment = { type: "comment", template: "Toca" };
const schedule = (cron: string) => ({ type: "schedule", cron });
const add = (over: { columnId?: string; dueDate?: string; title?: string } = {}) => {
  const { boardId, columns } = world.work.boards.tablero;
  const place = { workspaceId: world.workspaces.foc, boardId, columnId: columns.active };
  return addTask(db, { ...place, ...over }).then(({ id }) => id);
};
/** Una regla de `admin`, que vive en UTC. */
async function rule(
  trigger: object,
  conditions: object[] = [],
  nextAt?: string,
  actions: object[] = [comment],
) {
  await db.update(user).set({ timezone: "UTC" }).where(eq(user.id, world.people.admin));
  const automationId = await addAutomation(db, {
    projectId: world.resources.project,
    createdBy: world.people.admin,
    rule: { trigger, conditions, actions },
  });
  if (nextAt !== undefined) {
    await db
      .update(automations)
      .set({ nextAt, nextZone: "UTC" })
      .where(eq(automations.id, automationId));
  }
  return automationId;
}
const timed = async (input: { now: Temporal.Instant }) =>
  (await timedAutomations(db, input)).map(({ automationId }) => automationId);
const nextOf = async (automationId: string) => {
  const [row] = await db.select().from(automations).where(eq(automations.id, automationId));
  return row!.nextAt === null ? null : at(row!.nextAt).toString();
};
/** Los de una regla; sin decirla, todos. */
const fired = async (automationId?: string) =>
  (
    await db
      .select({ id: events.id, taskId: events.taskId, payload: events.payload })
      .from(events)
      .where(eq(events.type, "automation.due"))
      .orderBy(events.seq)
  )
    .filter(
      ({ payload }) =>
        automationId === undefined ||
        (payload as { automationId: string }).automationId === automationId,
    )
    .map(({ id, taskId }) => ({ id, taskId }));

test("la próxima vez, en la zona de quien la creó y con cambios de hora", () => {
  const next = (cron: string, zone: string, now: string) => nextRun(cron, zone, at(now)).toString();
  expect(next("0 9 * * *", "UTC", "2026-01-05T08:59:59Z")).toBe("2026-01-05T09:00:00Z");
  // Justo a la hora, la siguiente es mañana.
  expect(next("0 9 * * *", "UTC", "2026-01-05T09:00:00Z")).toBe("2026-01-06T09:00:00Z");
  expect(next("0 9 * * 1", "Asia/Tokyo", "2026-01-05T00:00:00Z")).toBe("2026-01-12T00:00:00Z");
  expect(next("0 9 31 * *", "UTC", "2026-01-31T10:00:00Z")).toBe("2026-03-31T09:00:00Z");
  expect(next("0 9 L * *", "UTC", "2026-01-31T10:00:00Z")).toBe("2026-02-28T09:00:00Z");
  // Madrid, 29 de marzo: a las 2:00 son las 3:00. Las 9:00 pasan de las 8 a las 7 UTC.
  expect(next("0 9 * * *", "Europe/Madrid", "2026-03-28T10:00:00Z")).toBe("2026-03-29T07:00:00Z");
  // Lo de las 2:30, que ese día no existe, no se pierde ni se repite.
  const gap = next("30 2 * * *", "Europe/Madrid", "2026-03-28T10:00:00Z");
  expect(gap.startsWith("2026-03-29T01:")).toBe(true);
  expect(next("30 2 * * *", "Europe/Madrid", gap)).toBe("2026-03-30T00:30:00Z");
  // Y las 2:30 del 25 de octubre, que se repiten, una sola vez.
  const twice = next("30 2 * * *", "Europe/Madrid", "2026-10-24T10:00:00Z");
  // Aunque el worker vuelva entre la primera y la segunda.
  const between = at("2026-10-25T01:10:00Z");
  expect(nextRun("30 2 * * *", "Europe/Madrid", between, at(twice)).toString()).toBe(
    "2026-10-26T01:30:00Z",
  );
  expect(next("30 2 * * *", "Europe/Madrid", twice)).toBe("2026-10-26T01:30:00Z");
});

test("automations.schedule-fires-once: una vez por hora señalada, solo en las abiertas que cumplen", async () => {
  const { columns } = world.work.boards.tablero;
  const [one, two] = [await add(), await add({ columnId: columns.not_started })];
  await add({ columnId: columns.done });
  await add({ columnId: columns.closed });
  const trashed = await add();
  await db.update(tasks).set({ deletedAt: "2026-01-01T00:00:00Z" }).where(eq(tasks.id, trashed));
  const automationId = await rule(schedule("0 9 * * *"), [], "2026-01-05T09:00:00Z");
  const fire = (now: string) => fireAutomation(db, { automationId, now: at(now) });

  expect(await timed({ now: at("2026-01-05T08:59:59Z") })).toEqual([]);
  expect(await fire("2026-01-05T08:59:59Z")).toBe(0);
  // Tres días tarde: una sola vez.
  const late = "2026-01-08T10:00:00Z";
  expect(await timedAutomations(db, { now: at(late) })).toEqual([{ automationId, expires: false }]);
  expect(await fire(late)).toBe(2);
  expect(await fire(late)).toBe(0);
  expect(await nextOf(automationId)).toBe("2026-01-09T09:00:00Z");
  const due = await fired();
  expect(new Set(due.map(({ taskId }) => taskId))).toEqual(new Set([one, two]));

  // La ejecuta el job de siempre, solo esa regla; repetido, no hace nada más.
  const other = await rule(schedule("0 9 * * *"));
  const eventId = due[0]!.id;
  expect(await dueAutomations(db, { eventId })).toEqual([automationId]);
  expect(await runAutomation(db, { automationId: other, eventId })).toEqual({ outcome: "skipped" });
  expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "done" });
  expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "skipped" });
  // Terminada entre que le tocó y ahora.
  await db.update(tasks).set({ columnId: columns.done }).where(eq(tasks.id, due[1]!.taskId!));
  expect(await runAutomation(db, { automationId, eventId: due[1]!.id })).toEqual({
    outcome: "skipped",
  });
  expect(await db.$count(automationRuns)).toBe(1);
});

/** Límite de los dos de abajo, que ejecutan la regla cientos de veces: con el equipo cargado pasan de los
 * 30 s de los demás. Solo corta un cuelgue. */
const ROTATES_MS = 120_000;

/** Un día de una regla: se dispara y se ejecuta por cada tarea que le toca. Devuelve cuáles y cómo acabó. */
async function runDay(automationId: string, date: string) {
  const seen = (await fired(automationId)).length;
  await fireAutomation(db, { automationId, now: at(`2026-01-${date}T09:00:00Z`) });
  const today = (await fired(automationId)).slice(seen);
  const outcomes = new Set<string>();
  for (const { id: eventId } of today) {
    outcomes.add((await runAutomation(db, { automationId, eventId })).outcome);
  }
  return { ids: today.map(({ taskId }) => taskId!), outcomes: [...outcomes] };
}

test(
  "automation.schedule-rotates: primero las que nunca tocó; después, las de hace más tiempo",
  async () => {
    // Dos veces el tope y la mitad: hacen falta tres días para llegar a todas.
    const ids: string[] = [];
    for (let index = 0; index < TASKS_PER_FIRING * 2.5; index += 1) ids.push(await add());
    const automationId = await rule(schedule("0 9 * * *"), [], "2026-01-05T09:00:00Z");
    const other = await rule(schedule("0 9 * * *"), [], "2026-01-05T09:00:00Z");
    const commented = async () =>
      new Set(
        (await db.select({ taskId: comments.taskId }).from(comments)).map((row) => row.taskId),
      );

    const done = ["done"];
    expect(await runDay(automationId, "05")).toEqual({ ids: ids.slice(0, 100), outcomes: done });
    expect(await commented()).toEqual(new Set(ids.slice(0, 100)));
    expect(await runDay(automationId, "06")).toEqual({ ids: ids.slice(100, 200), outcomes: done });
    const third = [...ids.slice(200), ...ids.slice(0, 50)];
    expect(await runDay(automationId, "07")).toEqual({ ids: third, outcomes: done });
    expect(await commented()).toEqual(new Set(ids));
    // Lo que tocó una regla no cuenta para otra.
    await fireAutomation(db, { automationId: other, now: at("2026-01-09T09:00:00Z") });
    expect((await fired(other)).map(({ taskId }) => taskId!)).toEqual(ids.slice(0, 100));
  },
  ROTATES_MS,
);

test(
  "automation.schedule-rotates: las que fallan gastan su turno y no se lo quitan a las demás",
  async () => {
    const ids: string[] = [];
    for (let index = 0; index < TASKS_PER_FIRING + 20; index += 1) ids.push(await add());
    const move = { type: "move", to: { category: "done" } };
    const start = "2026-01-05T09:00:00Z";
    const automationId = await rule(schedule("0 9 * * *"), [], start, [move]);
    // Las cien primeras no se pueden terminar: a cada una la bloquea otra, de otro proyecto.
    const { interno } = world.work.boards;
    const place = { workspaceId: world.workspaces.foc, boardId: interno.boardId };
    for (const taskId of ids.slice(0, 100)) {
      const blocker = await addTask(db, { ...place, columnId: interno.columns.active });
      await addDependency(db, {
        actor: session(world.people.owner),
        taskId,
        relation: "blocked_by",
        otherTaskId: blocker.id,
      });
    }
    expect(await runDay(automationId, "05")).toEqual({
      ids: ids.slice(0, 100),
      outcomes: ["failed"],
    });
    const second = await runDay(automationId, "06");
    expect(second.ids).toEqual([...ids.slice(100), ...ids.slice(0, 80)]);
    expect(second.outcomes).toEqual(["done", "failed"]);
  },
  ROTATES_MS,
);

test("las condiciones de la consulta dicen lo mismo que al ejecutar", async () => {
  const projectId = world.resources.project;
  const check = await addField(db, { projectId, type: "checkbox" });
  const text = await addField(db, { projectId, type: "text", name: "Cliente" });
  const { boardId, columns } = world.work.boards.tablero;
  const [tag] = await db
    .insert(tags)
    .values({ workspaceId: world.workspaces.foc, name: "revisar" })
    .returning({ id: tags.id });
  const [yes, no] = [await add(), await add({ columnId: columns.not_started })];
  await db.update(tasks).set({ priority: "high" }).where(eq(tasks.id, yes));
  await db
    .insert(taskTags)
    .values({ taskId: yes, tagId: tag!.id, workspaceId: world.workspaces.foc });
  const value = (taskId: string, fieldId: string, type: "text" | "checkbox", v: string | boolean) =>
    db
      .insert(customFieldValues)
      .values({ taskId, fieldId, type, value: v, workspaceId: world.workspaces.foc });
  await value(yes, text.fieldId, "text", "123");
  await value(no, check.fieldId, "checkbox", true);
  for (const [condition, expected] of [
    [{ type: "priority", priority: "high" }, [yes]],
    [{ type: "column", in: { columnId: columns.active } }, [yes]],
    [{ type: "column", in: { category: "not_started" } }, [no]],
    [{ type: "board", boardId }, [yes, no]],
    [{ type: "tag", tagId: tag!.id }, [yes]],
    [{ type: "field", fieldId: text.fieldId, value: "123" }, [yes]],
    [{ type: "field", fieldId: check.fieldId, value: false }, [yes]],
    [{ type: "field", fieldId: check.fieldId, value: true }, [no]],
    [{ type: "field", fieldId: crypto.randomUUID(), value: false }, []],
  ] as [object, string[]][]) {
    await db.delete(automations);
    const automationId = await rule(schedule("0 9 * * *"), [condition], "2026-01-05T09:00:00Z");
    await fireAutomation(db, { automationId, now: at("2026-01-05T09:00:00Z") });
    const due = await fired(automationId);
    expect(new Set(due.map(({ taskId }) => taskId)), JSON.stringify(condition)).toEqual(
      new Set(expected),
    );
    for (const { id: eventId } of due) {
      expect(await runAutomation(db, { automationId, eventId })).toEqual({ outcome: "done" });
    }
  }
});

test("por vencimiento: una vez por tarea y vencimiento, en la zona de quien la creó", async () => {
  const taskId = await add({ dueDate: "2026-01-06" });
  await add();
  const automationId = await rule({ type: "due_soon" });
  const fire = (now: string) => fireAutomation(db, { automationId, now: at(now) });
  expect(await fire("2026-01-05T08:59:00Z")).toBe(0);
  expect(await timedAutomations(db, { now: at("2026-01-05T09:00:00Z") })).toEqual([
    { automationId, expires: true },
  ]);
  expect(await fire("2026-01-05T09:00:00Z")).toBe(1);
  expect(await fire("2026-01-05T09:01:00Z")).toBe(0);
  const [due] = await fired();
  expect(due!.taskId).toBe(taskId);
  expect(await runAutomation(db, { automationId, eventId: due!.id })).toEqual({ outcome: "done" });
  await db.update(tasks).set({ dueTime: "20:00" }).where(eq(tasks.id, taskId));
  expect(await fire("2026-01-05T20:00:00Z")).toBe(1);
  // De vuelta al de antes, que ya disparó.
  await db.update(tasks).set({ dueTime: null }).where(eq(tasks.id, taskId));
  expect(await fire("2026-01-05T20:01:00Z")).toBe(0);
});

test("lo que ya no toca al ejecutarla no se hace: otra fecha u otro horario", async () => {
  const taskId = await add({ dueDate: "2026-01-06" });
  const soon = await rule({ type: "due_soon" });
  await fireAutomation(db, { automationId: soon, now: at("2026-01-05T09:00:00Z") });
  const [due] = await fired(soon);
  const run = (automationId: string, eventId: string) =>
    runAutomation(db, { automationId, eventId });
  for (const change of [
    { dueDate: "2026-02-01" },
    { dueDate: "2026-01-06", dueTime: "10:00" },
    { dueDate: null, dueTime: null },
  ]) {
    await db.update(tasks).set(change).where(eq(tasks.id, taskId));
    expect(await run(soon, due!.id)).toEqual({ outcome: "skipped" });
  }
  await db.update(tasks).set({ dueDate: "2026-01-06" }).where(eq(tasks.id, taskId));
  expect(await run(soon, due!.id)).toEqual({ outcome: "done" });

  const daily = await rule(schedule("0 9 * * *"), [], "2026-01-05T09:00:00Z");
  await fireAutomation(db, { automationId: daily, now: at("2026-01-05T09:00:00Z") });
  const [nine] = await fired(daily);
  const moved = { trigger: schedule("0 17 * * *"), conditions: [], actions: [comment] };
  await updateAutomation(db, {
    actor: session(world.people.admin),
    automationId: daily,
    rule: moved,
  });
  expect(await run(daily, nine!.id)).toEqual({ outcome: "skipped" });
});

test("si quien la creó se cambia de zona, le toca a su hora de ahora", async () => {
  await add();
  const automationId = await rule(schedule("0 9 * * *"), [], "2026-01-05T09:00:00Z");
  const now = at("2026-01-04T12:00:00Z");
  expect(await timed({ now })).toEqual([]);
  await db.update(user).set({ timezone: "Asia/Tokyo" }).where(eq(user.id, world.people.admin));
  expect(await timed({ now })).toEqual([automationId]);
  expect(await fireAutomation(db, { automationId, now })).toBe(0);
  expect(await nextOf(automationId)).toBe("2026-01-05T00:00:00Z");
  expect(await timed({ now })).toEqual([]);
  expect(await fireAutomation(db, { automationId, now: at("2026-01-05T00:00:00Z") })).toBe(1);
});

test("cambiar de zona ni la adelanta ni la repite el mismo día", async () => {
  await add();
  const zone = (timezone: string) =>
    db.update(user).set({ timezone }).where(eq(user.id, world.people.admin));
  const automationId = await rule(schedule("0 9 * * *"), [], "2026-01-05T09:00:00Z");
  const fire = (now: string) => fireAutomation(db, { automationId, now: at(now) });
  // A las 9:01 UTC son las 4:01 en Nueva York: aún no le toca.
  await zone("America/New_York");
  expect(await fire("2026-01-05T09:01:00Z")).toBe(0);
  expect(await nextOf(automationId)).toBe("2026-01-05T14:00:00Z");
  expect(await fire("2026-01-05T14:00:00Z")).toBe(1);
  // Ya se disparó el día 5: en Los Ángeles, donde aún no son las 9 del 5, le toca el 6.
  await zone("America/Los_Angeles");
  expect(await fire("2026-01-05T15:00:00Z")).toBe(0);
  expect(await nextOf(automationId)).toBe("2026-01-06T17:00:00Z");
  // Con el worker parado varios días y otra zona, una sola vez.
  await zone("UTC");
  expect(await fire("2026-01-09T12:00:00Z")).toBe(1);
  expect(await nextOf(automationId)).toBe("2026-01-10T09:00:00Z");
});

test("cambiar a una zona con la misma hora no se salta la que ya tocaba", async () => {
  await add();
  const automationId = await rule(schedule("0 9 * * *"), [], "2026-01-05T09:00:00Z");
  await db.update(user).set({ timezone: "Europe/London" }).where(eq(user.id, world.people.admin));
  expect(await fireAutomation(db, { automationId, now: at("2026-01-05T09:00:08Z") })).toBe(1);
  expect(await nextOf(automationId)).toBe("2026-01-06T09:00:00Z");
});

test("la que ya había pasado en la zona nueva, con el worker parado, se recupera", async () => {
  await add();
  const zone = (timezone: string) =>
    db.update(user).set({ timezone }).where(eq(user.id, world.people.admin));
  const automationId = await rule(schedule("0 9 * * *"), [], "2026-01-04T14:00:00Z");
  const fire = (now: string) => fireAutomation(db, { automationId, now: at(now) });
  await zone("America/New_York");
  await db
    .update(automations)
    .set({ nextZone: "America/New_York" })
    .where(eq(automations.id, automationId));
  expect(await fire("2026-01-04T14:00:05Z")).toBe(1);
  await zone("UTC");
  expect(await fire("2026-01-05T13:00:00Z")).toBe(1);
  expect(await fire("2026-01-05T14:05:00Z")).toBe(0);
  expect(await nextOf(automationId)).toBe("2026-01-06T09:00:00Z");
});

test("la que se recupera tras una parada es la de ese día, también al cambiar de zona", async () => {
  await add();
  const automationId = await rule(schedule("0 9 * * *"), [], "2026-01-05T09:00:00Z");
  const fire = (now: string) => fireAutomation(db, { automationId, now: at(now) });
  expect(await fire("2026-01-09T12:00:00Z")).toBe(1);
  await db
    .update(user)
    .set({ timezone: "America/New_York" })
    .where(eq(user.id, world.people.admin));
  expect(await fire("2026-01-09T14:30:00Z")).toBe(0);
  expect(await nextOf(automationId)).toBe("2026-01-10T14:00:00Z");
});

test("unos segundos tarde, al otro lado de la medianoche, no se salta el día siguiente", async () => {
  await add();
  const automationId = await rule(schedule("59 23 * * *"), [], "2026-01-05T23:59:00Z");
  expect(await fireAutomation(db, { automationId, now: at("2026-01-06T00:00:05Z") })).toBe(1);
  expect(await nextOf(automationId)).toBe("2026-01-06T23:59:00Z");
});

test("parada, archivado su proyecto o sin quien la creó: no actúa", async () => {
  await add();
  const now = at("2026-01-05T09:00:00Z");
  const automationId = await rule(schedule("0 9 * * *"), [], "2026-01-05T09:00:00Z");
  await db.update(automations).set({ enabled: false });
  expect(await timed({ now })).toEqual([]);
  expect(await fireAutomation(db, { automationId, now })).toBe(0);
  await db.update(automations).set({ enabled: true });
  const mine = eq(projects.id, world.resources.project);
  await db.update(projects).set({ archivedAt: "2026-01-01T00:00:00Z" }).where(mine);
  expect(await fireAutomation(db, { automationId, now })).toBe(0);
  // Al desarchivarlo no se dispara lo de entonces.
  expect(await nextOf(automationId)).toBe("2026-01-06T09:00:00Z");
  await db.update(projects).set({ archivedAt: null }).where(mine);
  await db.update(automations).set({ createdBy: null });
  expect(await fireAutomation(db, { automationId, now: at("2026-01-06T09:00:00Z") })).toBe(1);
  const [due] = await fired();
  expect(await runAutomation(db, { automationId, eventId: due!.id })).toEqual({
    outcome: "paused",
  });
  expect(await automationState(db, automationId)).toEqual({ enabled: false, paused: true });
});

test("guardarla o activarla apunta cuándo le toca; cambiarle el nombre, no", async () => {
  const actor = session(world.people.admin);
  const projectId = world.resources.project;
  const draft = { trigger: schedule("0 9 * * *"), conditions: [], actions: [comment] };
  await expect(
    createAutomation(db, {
      actor,
      projectId,
      name: "Cada minuto",
      rule: { ...draft, trigger: schedule("* * * * *") },
    }),
  ).rejects.toMatchObject({ reason: "automation_invalid" });
  const { automationId } = await createAutomation(db, { actor, projectId, name: "R", rule: draft });
  const soon = await nextOf(automationId);
  expect(Temporal.Instant.compare(soon!, Temporal.Now.instant())).toBe(1);

  const past = "2026-01-05T09:00:00Z";
  await db.update(automations).set({ nextAt: past }).where(eq(automations.id, automationId));
  await updateAutomation(db, { actor, automationId, name: "Otra" });
  expect(await nextOf(automationId)).toBe(past);
  await updateAutomation(db, { actor, automationId, enabled: false });
  expect(await nextOf(automationId)).toBeNull();
  await updateAutomation(db, { actor, automationId, enabled: true });
  expect(await nextOf(automationId)).toBe(soon);
  await updateAutomation(db, {
    actor,
    automationId,
    rule: { ...draft, trigger: { type: "due_soon" } },
  });
  expect(await nextOf(automationId)).toBeNull();
  const saved = and(eq(automations.id, automationId), eq(automations.enabled, true));
  expect(await db.$count(automations, saved)).toBe(1);
});
