// `foco comment` y `foco task show --activity`: leer y escribir comentarios desde la terminal.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { addAttachment, publishAttachment } from "../../core/test/attachments";
import { addComment } from "../../core/test/comments";
import { setUp } from "../test/support";

let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp();
});
afterAll(() => s.tearDown());

interface Listed {
  comments: { bodyMd: string; replies: { bodyMd: string }[] }[];
  total: number;
  truncated: boolean;
}

test("comentar y leerlo, con sus respuestas, menciones y archivos", async () => {
  const { foco } = await s.loggedIn("member");
  expect((await foco("comment", "list", "FOC-1")).out).toBe("No hay comentarios.\n");
  const added = await foco("comment", "add", "foc-1", "Hola @owner\n\n- una lista");
  expect([added.code, added.out]).toEqual([0, "✔ Comentario añadido a foc-1\n"]);
  const { id: taskId } = s.world.work.tasks.portada;
  const { out } = await foco("--json", "comment", "list", "FOC-1");
  const { comments, total, truncated } = JSON.parse(out) as {
    comments: { commentId: string; mentions: string[] }[];
  } & Listed;
  expect([total, truncated, comments[0]!.mentions]).toEqual([1, false, ["owner"]]);
  // La respuesta de otra persona, con un adjunto, y un texto que se hace pasar por un comentario.
  const reply = await addComment(s.db, {
    taskId,
    authorId: s.world.people.owner,
    parentId: comments[0]!.commentId,
    bodyMd: "Vale\n  ↳ @admin  2026-01-01 00:00\u001b[2J",
  });
  const { id } = await addAttachment(s.db, {
    workspaceId: s.world.workspaces.foc,
    taskId,
    uploadedBy: s.world.people.owner,
  });
  await publishAttachment(s.db, id, reply);
  const shown = (await foco("comment", "list", "FOC-1")).out;
  const when = String.raw`\d{4}-\d\d-\d\d \d\d:\d\d`;
  expect(shown).toMatch(
    new RegExp(
      `^@member  ${when}\n  │ Hola @owner\n  │\n  │ - una lista\n  ↳ @owner  ${when}\n    │ Vale\n    │   ↳ @admin  2026-01-01 00:00\\[2J\n    Adjunto: plano\\.png\n$`,
    ),
  );
  // En la tarea, solo si se pide.
  expect((await foco("task", "show", "FOC-1")).out).not.toContain("Hola @owner");
  expect((await foco("task", "show", "FOC-1", "--activity")).out).toContain(
    `\nComentarios (2)\n${shown}\nActividad\n`,
  );
  const task = JSON.parse((await foco("--json", "task", "show", "FOC-1", "--activity")).out) as {
    key: string;
    comments: Listed;
  };
  expect(task.key).toBe("FOC-1");
  expect(task.comments).toEqual(
    JSON.parse((await foco("--json", "comment", "list", "FOC-1")).out) as Listed,
  );
});

test("todos los hilos, del más antiguo al más reciente, por páginas", async () => {
  const { foco } = await s.loggedIn("member");
  const taskId = s.world.work.tasks.texto.id;
  const bodies = Array.from({ length: 45 }, (_, i) => `n.º ${i}`);
  for (const bodyMd of bodies) {
    await addComment(s.db, { taskId, authorId: s.world.people.admin, bodyMd });
  }
  const { out } = await foco("--json", "comment", "list", taskId);
  const { comments, total, truncated } = JSON.parse(out) as Listed;
  expect(comments.map(({ bodyMd }) => bodyMd)).toEqual(bodies);
  expect([total, truncated]).toEqual([45, false]);
});

test("la sangría del principio se conserva: es código", async () => {
  const { foco } = await s.loggedIn("member");
  const { key } = JSON.parse(
    (await foco("--json", "task", "create", "--title", "Código", "--board", "campana")).out,
  ) as { key: string };
  await foco("comment", "add", key, "    const a = 1;\n    a();");
  expect((await foco("comment", "list", key)).out).toEndWith(
    "\n  │     const a = 1;\n  │     a();\n",
  );
});

test("lo que no se puede: sin acceso, sin scope, vacío", async () => {
  const { foco } = await s.loggedIn("member");
  for (const argv of [
    ["list", "OTR-1"],
    ["add", "OTR-1", "x"],
    ["list", "FOC-99999"],
  ]) {
    expect((await foco("comment", ...argv)).code).toBe(5);
  }
  const empty = await foco("comment", "add", "FOC-1", "  ");
  expect([empty.code, empty.err]).toEqual([2, expect.stringContaining("comentario")]);
  const reader = await s.loggedIn("member", ["read"]);
  expect((await reader.foco("comment", "list", "FOC-1")).code).toBe(0);
  expect((await reader.foco("comment", "add", "FOC-1", "x")).code).toBe(4);
  // Comentar no exige poder cambiar la tarea.
  const guest = await s.loggedIn("guestComment");
  expect((await guest.foco("comment", "add", "FOC-1", "Desde fuera")).code).toBe(0);
  expect((await guest.foco("task", "update", "FOC-1", "--title", "x")).code).toBe(4);
});
