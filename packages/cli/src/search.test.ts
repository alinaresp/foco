// `foco search`, `foco notification`, `foco task field` y `foco task link`, y sus tools (TRD §10): lo mismo
// en la terminal y en el MCP, y nada que quien llama no pueda leer.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { addComment } from "../../core/test/comments";
import { addField } from "../../core/test/fields";
import { mentioned } from "../../core/test/notifications";
import { member } from "../../core/src/db/schema/auth";
import { grants } from "../../core/src/db/schema/grants";
import { assistant } from "../test/mcp";
import { setUp } from "../test/support";

let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp({ unlimited: true });
});
afterAll(() => s.tearDown());

async function connected(...args: Parameters<typeof s.loggedIn>) {
  const machine = await s.loggedIn(...args);
  const data = async <T>(...argv: string[]) => {
    const { code, out, err } = await machine.foco("--json", ...argv);
    if (code !== 0) throw new Error(`${argv.join(" ")}: ${err}`);
    return JSON.parse(out) as T;
  };
  return { ...machine, ...(await assistant(machine.io)), data };
}
interface Found {
  tasks: { key: string }[];
  comments: { key: string; excerpt: string }[];
  truncated: boolean;
}

test("buscar: tareas y comentarios, igual en la terminal y en el MCP", async () => {
  const { foco, call, data } = await connected("member");
  const { key } = await data<{ key: string }>(
    ...["task", "create", "--title", "Fachada ventilada", "--board", "campana"],
  );
  const [{ id: taskId }] = (
    await s.db.execute(`SELECT id FROM tasks WHERE title = 'Fachada ventilada'`)
  ).rows as [{ id: string }];
  await addComment(s.db, {
    taskId,
    authorId: s.world.people.owner,
    bodyMd: "Falta el andamio\u001b[2J <b>grande</b>",
  });
  const shown = await foco("search", "fachadas");
  expect([shown.code, shown.out]).toEqual([0, expect.stringContaining("Fachada ventilada")]);
  const comments = await foco("search", "andamio");
  expect(comments.out).toContain(key);
  expect(comments.out).not.toContain("\u001b");
  for (const text of ["fachadas", "andamio", key]) {
    const found = await data<Found>("search", text);
    expect(found.tasks.length + found.comments.length, text).toBe(1);
    expect(found.truncated).toBe(false);
    expect((await call("search", { text })).data).toEqual(found);
  }
  expect((await foco("search", "nadadeesto")).out).toBe("No se ha encontrado nada.\n");
  const long = await foco("search", "x".repeat(900));
  expect([long.code, long.err]).toEqual([2, expect.stringContaining("búsqueda")]);
});

test("search.no-leak-property: con un token se encuentra justo lo que se puede leer", async () => {
  const owner = await connected("owner");
  await s.db.execute(`UPDATE tasks SET title = title || ' zigurat'`);
  const taskIds = Object.values(s.world.work.tasks).map(({ id }) => id);
  for (const taskId of taskIds) {
    await addComment(s.db, { taskId, authorId: s.world.people.owner, bodyMd: "obelisco" });
  }
  const keys = ["FOC", "OTR"].flatMap((key) =>
    Array.from({ length: 12 }, (_, n) => `${key}-${n + 1}`),
  );
  const { tasks: all } = await owner.data<Found>("search", "zigurat");
  expect(all.length).toBeGreaterThan(2);
  let hidden = 0;
  for (const who of ["member", "guestView", "guestComment", "guestEdit", "outsider"] as const) {
    const { foco, data, call } = await connected(who);
    for (const workspace of ["FOC", "OTR"]) {
      const found = await call("search", { text: "zigurat", workspace });
      const comments = await call("search", { text: "obelisco", workspace });
      if (found.isError) {
        // No es de ese workspace: no existe.
        expect([who, found.data]).toMatchObject([who, { error: { reason: "not_found" } }]);
        continue;
      }
      const seen = new Set((found.data as Found).tasks.map(({ key }) => key));
      const commented = (comments.data as Found).comments.map(({ key }) => key);
      for (const key of keys.filter((one) => one.startsWith(workspace))) {
        const { code, out } = await foco("--json", "task", "show", key);
        const readable = code === 0 && !(JSON.parse(out) as { trashed: boolean }).trashed;
        if (!readable) hidden += 1;
        if (!readable) expect([who, key, seen.has(key)]).toEqual([who, key, false]);
        if (!readable) expect([who, key, commented.includes(key)]).toEqual([who, key, false]);
      }
      for (const key of [...seen, ...commented]) {
        expect(await data<{ key: string }>("task", "show", key), who).toMatchObject({ key });
      }
    }
  }
  expect(hidden).toBeGreaterThan(0);
});

test("notificaciones: verlas y marcarlas leídas, solo las propias", async () => {
  const { foco, call, data } = await connected("member");
  expect((await foco("notification", "list")).out).toBe("No tienes notificaciones.\n");
  const first = await mentioned(s.db, s.world, "member");
  const last = await mentioned(s.db, s.world, "member");
  const foreign = await mentioned(s.db, s.world, "admin");
  type List = { notifications: { notificationId: string; read: boolean }[]; before: string | null };
  const list = () => data<List>("notification", "list");
  expect((await list()).notifications.map((one) => one.notificationId)).toEqual([last, first]);
  const shown = (await foco("notification", "list")).out;
  expect(shown).toMatch(new RegExp(`● .*te mencionó en un comentario.*FOC-1 .*${last}`));

  expect((await foco("notification", "read", last)).out).toBe(`✔ Leída: ${last}\n`);
  expect((await foco("notification", "read", last)).code).toBe(0);
  expect((await list()).notifications.map((one) => one.read)).toEqual([true, false]);
  expect((await call("mark_notification_read", { notification: first })).isError).toBe(false);
  expect((await list()).notifications.map((one) => one.read)).toEqual([true, true]);

  // Por páginas, sin repetir ni saltarse ninguna.
  const page = (await call("list_notifications", { limit: 1 })).data as List;
  expect([page.notifications.length, page.before]).toEqual([1, last]);
  expect((await call("list_notifications", { limit: 1, before: last })).data).toMatchObject({
    notifications: [{ notificationId: first }],
    truncated: false,
    before: null,
  });

  const older = await data<List>("notification", "list", "--before", last);
  expect(older.notifications.map((one) => one.notificationId)).toEqual([first]);

  // notifications.markRead-foreign-returns-not-found, también con un token.
  for (const id of [foreign, crypto.randomUUID(), "nada"]) {
    expect((await foco("notification", "read", id)).code, id).toBe(5);
    expect((await call("mark_notification_read", { notification: id })).data).toMatchObject({
      error: { reason: "not_found" },
    });
  }
  const reader = await connected("member", ["read"]);
  expect((await reader.foco("notification", "read", last)).code).toBe(4);
  const writer = await connected("member", ["write"]);
  expect((await writer.foco("notification", "list")).code).toBe(4);
});

test("poner el valor de un campo según su tipo, y vaciarlo", async () => {
  const { foco, call, data } = await connected("member");
  await s.assign("member", "FOC-1");
  const projectId = s.world.resources.project;
  for (const field of [
    { name: "Coste a=b", type: "number" },
    { name: "Entrega", type: "date" },
    { name: "Pagado", type: "checkbox" },
    { name: "Estado", type: "select", options: ["En curso", "Listo"] },
    { name: "Nota", type: "text" },
  ] as const) {
    await addField(s.db, {
      ...field,
      projectId,
      options: [...("options" in field ? field.options : [])],
    });
  }
  const set = (typed: string) => data("task", "field", "FOC-1", typed);
  const huge = await foco("task", "field", "FOC-1", `Coste a=b=${"9".repeat(400)}`);
  expect([huge.code, huge.err]).toEqual([2, expect.stringContaining("tan grande")]);
  const tiny = await foco("task", "field", "FOC-1", `Coste a=b=0,${"0".repeat(400)}1`);
  expect([tiny.code, tiny.err]).toEqual([2, expect.stringContaining("tan pequeño")]);
  expect(await set("coste a=b=12,5")).toEqual({ key: "FOC-1", field: "Coste a=b", value: 12.5 });
  expect(await set("Entrega=2027-01-31")).toMatchObject({ value: "2027-01-31" });
  expect(await set("Pagado=sí")).toMatchObject({ value: true });
  expect(await set("Estado=listo")).toMatchObject({ value: "Listo" });
  expect(await set("Nota=a = b")).toMatchObject({ field: "Nota", value: "a = b" });
  // Un campo nuevo no cambia en silencio a cuál va lo que ya se escribía.
  await addField(s.db, { name: "Nota=a", type: "text", projectId, options: [] });
  const either = await foco("task", "field", "FOC-1", "Nota=a = b");
  expect([either.code, either.err]).toEqual([2, expect.stringContaining("más de un campo")]);
  // Y el id que se pide a cambio no se confunde con otro nombre.
  const task = await data<{ fields: { fieldId: string; name: string }[] }>("task", "show", "FOC-1");
  const { fieldId } = task.fields.find(({ name }) => name === "Nota")!;
  await addField(s.db, { name: `${fieldId}=a`, type: "text", projectId, options: [] });
  expect(await set(`${fieldId}=a = b`)).toMatchObject({ field: "Nota", value: "a = b" });
  const shown = (await foco("task", "show", "FOC-1")).out;
  for (const line of [/Coste a=b +12.5/, /Pagado +sí/, /Estado +Listo/, /Nota +a = b/]) {
    expect(shown).toMatch(line);
  }
  expect((await foco("task", "field", "FOC-1", "Nota=")).out).toBe("✔ FOC-1: Nota, sin valor\n");

  const field = (name: string, value: unknown) =>
    call("set_custom_field", { task: "FOC-1", field: name, value });
  expect((await field("Coste a=b", 7)).data).toMatchObject({ value: 7 });
  expect((await field("Pagado", false)).data).toMatchObject({ value: false });
  expect((await field("Estado", "En curso")).data).toMatchObject({ value: "En curso" });
  expect((await field("Entrega", null)).data).toMatchObject({ value: null });

  // Lo que no vale no se convierte en otra cosa, y se dice qué se admite.
  for (const typed of [
    "Coste a=b=mucho",
    "Coste a=b=1e999",
    "Entrega=mañana",
    "Entrega=2027-02-30",
    "Pagado=quizá",
    "Pagado",
  ]) {
    expect((await foco("task", "field", "FOC-1", typed)).code, typed).toBe(2);
  }
  expect((await field("Pagado", 1)).data).toMatchObject({
    error: { reason: "field_value_invalid" },
  });
  for (const typed of ["Estado=Otro", "Nadie=1"]) {
    expect((await foco("task", "field", "FOC-1", typed)).code, typed).toBe(5);
  }
  expect((await foco("task", "field", "OTR-1", "Nota=x")).code).toBe(5);
  const viewer = await connected("guestView");
  expect((await viewer.foco("task", "field", "FOC-1", "Nota=x")).code).toBe(4);
});

test("unir y separar tareas; lo que cerraría un ciclo no se une", async () => {
  const { foco, call, data } = await connected("member");
  const add = async (title: string) =>
    (await data<{ key: string }>("task", "create", "--title", title, "--board", "campana")).key;
  const [one, two, three] = [await add("Muros"), await add("Tejado"), await add("Pintura")];
  const link = (from: string, type: string, to: string) =>
    foco("task", "link", from, "--type", type, "--to", to);
  const made = await link(one, "blocks", two);
  expect([made.code, made.out]).toEqual([0, `✔ ${one} bloquea a ${two}\n`]);
  expect((await foco("task", "show", two)).out).toMatch(
    new RegExp(`Dependencias\\n +bloqueada por +${one} +Muros`),
  );
  expect(
    (await call("add_dependency", { task: three, type: "blocked_by", other: two })).data,
  ).toEqual({ key: three, type: "blocked_by", to: two });
  const cycle = await link(three, "blocks", one);
  expect([cycle.code, cycle.err]).toEqual([1, expect.stringContaining("entre sí")]);
  const again = await link(two, "relates_to", one);
  expect([again.code, again.err]).toEqual([1, expect.stringContaining("Ya hay")]);
  expect((await link(one, "blocks", one)).code).toBe(2);
  expect((await link(one, "sigue_a", two)).code).toBe(2);
  expect((await link(one, "blocks", "OTR-1")).code).toBe(5);

  expect((await foco("task", "unlink", two, "--to", one)).out).toBe(
    `✔ ${two} y ${one} ya no están unidas\n`,
  );
  const none = await foco("task", "unlink", two, "--to", one);
  expect([none.code, none.err]).toEqual([5, expect.stringContaining("No hay ninguna")]);
  expect((await call("remove_dependency", { task: two, other: three })).isError).toBe(false);
  expect((await call("get_task", { task: two })).data).toMatchObject({ dependencies: [] });

  // deps.cross-workspace: que se pueda ver no la acerca.
  const otr = s.world.workspaces.otr;
  const userId = s.world.people.member;
  await s.db.insert(member).values({ organizationId: otr, userId, role: "guest" });
  await s.db.insert(grants).values({
    workspaceId: otr,
    userId,
    resourceType: "task",
    resourceId: s.world.work.tasks.factura.id,
    level: "view",
    grantedBy: s.world.people.outsider,
  });
  expect((await foco("task", "show", "OTR-1")).code).toBe(0);
  expect((await link(one, "blocks", "OTR-1")).code).toBe(5);

  // Hace falta poder cambiar las dos.
  const viewer = await connected("guestView");
  expect((await viewer.foco("task", "link", one, "--type", "blocks", "--to", two)).code).toBe(4);
});
