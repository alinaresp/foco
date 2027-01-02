// `foco task show --activity`: lo que ha pasado en una tarea, con quién y desde dónde.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { setUp } from "../test/support";

let s: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  s = await setUp();
});
afterAll(() => s.tearDown());

interface Shown {
  activity: { entries: { kind: string; client: string; details: string[] }[]; truncated: boolean };
}

test("lo que se hizo, de lo más antiguo a lo más reciente", async () => {
  const { foco } = await s.loggedIn("member");
  const made = await foco(
    "--json",
    "task",
    "create",
    "--title",
    "Con pasado",
    "--board",
    "campana",
  );
  const { key } = JSON.parse(made.out) as { key: string };
  await foco("task", "update", key, "--priority", "high", "--due", "2036-12-20");
  await foco("task", "assign", key, "@owner");
  const { out, err } = await foco("task", "show", key, "--activity");
  const lines = out.slice(out.indexOf("\nActividad\n") + 11).split("\n");
  const at = String.raw`\d{4}-\d{2}-\d{2} \d{2}:\d{2}`;
  expect(lines).toEqual([
    expect.stringMatching(new RegExp(`^${at}  member creó la tarea \\(terminal\\)$`)),
    expect.stringMatching(new RegExp(`^${at}  member asignó la tarea: member \\(terminal\\)$`)),
    expect.stringMatching(
      new RegExp(`^${at}  member cambió la tarea: prioridad, vencimiento \\(terminal\\)$`),
    ),
    expect.stringMatching(new RegExp(`^${at}  member asignó la tarea: owner \\(terminal\\)$`)),
    "",
  ]);
  expect(err).toBe("");
  const { activity } = JSON.parse(
    (await foco("--json", "task", "show", key, "--activity")).out,
  ) as Shown;
  expect(activity.entries.map(({ kind }) => kind)).toEqual([
    "task.created",
    "task.assigned",
    "task.updated",
    "task.assigned",
  ]);
  expect(activity.truncated).toBe(false);
  // Sin pedirla, no se lee.
  expect((await foco("task", "show", key)).out).not.toContain("Actividad");
});

test("adv.cli.terminal-escapes: un nombre no puede hacerse pasar por otra línea", async () => {
  const { foco } = await s.loggedIn("member");
  const made = await foco("--json", "task", "create", "--title", "Con tag", "--board", "campana");
  const { key } = JSON.parse(made.out) as { key: string };
  await foco("task", "tag", key, "--add", "uno\u202edos\u001b[2J");
  const { out } = await foco("task", "show", key, "--activity");
  expect(out).not.toContain("\u202e");
  expect(out).not.toContain("\u001b");
});

test("más de una página: se dice que hay anteriores", async () => {
  const { foco } = await s.loggedIn("member");
  const made = await foco("--json", "task", "create", "--title", "Larga", "--board", "campana");
  const { key } = JSON.parse(made.out) as { key: string };
  for (let n = 0; n < 50; n += 1) {
    await foco("task", "update", key, "--priority", n % 2 === 0 ? "high" : "low");
  }
  const { out, err } = await foco("task", "show", key, "--activity");
  expect(out).not.toContain("creó la tarea");
  expect(err).toContain("hay actividad anterior");
});
