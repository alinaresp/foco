// Dependencias en la web (FLUJO §23): se añaden buscando por clave, la tarjeta bloqueada lleva el candado
// y pasarla a hecha se pregunta antes. deps.cross-workspace: la tarea de otro workspace ni se encuentra
// ni se puede unir.
import type { Page } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { WEB_URL } from "./support/env";
import { expect, test } from "./support/test";
import { textOutsideCatalog } from "./support/visible-text";

const EMAIL = "fermina@foco.test";

async function clean(page: Page) {
  expect(await textOutsideCatalog(page)).toEqual([]);
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await violations(page), colorScheme).toEqual([]);
  }
}

async function board(page: Page, name: string, key: string) {
  await mutate(page, "workspaces.create", { name, key });
  const mine = await query<{ workspaceId: string; key: string; slug: string }[]>(
    page,
    "workspaces.list",
  );
  const { workspaceId, slug } = mine.find((other) => other.key === key)!;
  const project = await mutate<{ projectId: string; slug: string }>(page, "projects.create", {
    workspaceId,
    name: "Obra",
  });
  const made = await mutate<{ boardId: string; slug: string }>(page, "boards.create", {
    projectId: project.projectId,
    name: "Sprint",
  });
  const add = (title: string) =>
    mutate<{ taskId: string; key: string }>(page, "tasks.create", { boardId: made.boardId, title });
  return {
    workspaceId,
    projectId: project.projectId,
    url: `/w/${slug}/p/${project.slug}/b/${made.slug}`,
    boardId: made.boardId,
    add,
  };
}

test("dependencias: por clave, con candado y preguntando antes de darla por hecha", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signUp(page, EMAIL);
  await page.goto(await linkFromMailbox(page, EMAIL, "/verificar?token="));
  await page.getByRole("button", { name: "Confirmar mi email" }).click();
  await page.waitForURL("**/w/nuevo");
  const away = await board(page, "Fuera", "FUE");
  const foreign = await away.add("Tarea de fuera");
  const here = await board(page, "Reforma", "REF");
  const paint = await here.add("Pintar");
  const plaster = await here.add("Enlucir");

  await page.goto(`/t/${paint.key}`);
  const section = page.getByRole("region", { name: "Dependencias" });
  const trigger = section.getByRole("button", { name: "Añadir dependencia" });
  const search = section.getByLabel("Tarea");
  await trigger.click();
  await expect(search).toBeFocused();
  // La de otro workspace no se encuentra, ni se une pidiéndolo a mano.
  await search.fill(foreign.key);
  await expect(section.getByText("Ninguna tarea")).toBeVisible();
  for (const otherTaskId of [foreign.taskId, foreign.key]) {
    const response = await page.request.post("/api/trpc/dependencies.add", {
      headers: { origin: WEB_URL },
      data: { taskId: paint.taskId, otherTaskId, relation: "blocks" },
    });
    expect(response.status()).toBe(404);
  }
  // Ni ella misma.
  await search.fill(paint.key);
  await expect(section.getByText("Ninguna tarea")).toBeVisible();
  await search.fill(plaster.key);
  await expect(section.getByText("Tareas encontradas: 1")).toBeVisible();
  await clean(page);
  await section.getByRole("button", { name: "Enlucir" }).click();
  await expect(
    section.getByRole("list", { name: "Bloqueada por" }).getByRole("link", { name: "Enlucir" }),
  ).toBeVisible();
  await expect(trigger).toBeFocused();
  await clean(page);

  // Pasarla a hecha desde la tarea pregunta antes; decir que no la deja donde está.
  const column = page.getByLabel("Columna", { exact: true });
  const before = await column.inputValue();
  const dialog = page.getByRole("dialog", { name: `${paint.key} está bloqueada` });
  await column.selectOption({ label: "Hecho" });
  await expect(dialog.getByText(plaster.key)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "No, dejarla" })).toBeFocused();
  await clean(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(column).toHaveValue(before);
  await expect(column).toBeFocused();

  // La otra cerraría un ciclo: se dice.
  await page.goto(`/t/${plaster.key}`);
  await expect(section.getByRole("list", { name: "Bloquea", exact: true })).toBeVisible();
  const third = await here.add("Recoger");
  await mutate(page, "dependencies.add", {
    taskId: paint.taskId,
    otherTaskId: third.taskId,
    relation: "blocks",
  });
  await trigger.click();
  await search.fill(third.key);
  await section.getByRole("button", { name: "Recoger" }).click();
  await expect(section.getByText("se bloquearían entre sí")).toBeVisible();
  await section.getByRole("button", { name: "Cancelar" }).click();
  await expect(trigger).toBeFocused();

  // En el tablero, el candado con la clave; con el teclado también se pregunta.
  await page.goto(here.url);
  const card = page.getByRole("article").filter({ hasText: "Pintar" });
  await expect(card.getByText(`Bloqueada por ${plaster.key}`)).toBeAttached();
  await expect(
    page.getByRole("article").filter({ hasText: "Enlucir" }).getByText("Bloqueada por"),
  ).toHaveCount(0);
  await clean(page);
  const menu = card.getByRole("button", { name: `Acciones de ${paint.key}` });
  await menu.focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page.getByRole("region", { name: "Columna En progreso" })).toContainText("Pintar");
  await expect(menu).toBeFocused();
  await page.keyboard.press("Alt+ArrowRight");
  await dialog.getByRole("button", { name: "No, dejarla" }).click();
  await expect(menu).toBeFocused();
  await expect(page.getByRole("region", { name: "Columna En progreso" })).toContainText("Pintar");
  await page.keyboard.press("Alt+ArrowRight");
  await expect(dialog).toBeVisible();
  // Con la pregunta abierta, otra columna ocupa el sitio de al lado: va adonde se preguntó.
  const columns = (await query<{ columns: { id: string; name: string }[] }>(page, "tasks.list", {
    boardId: here.boardId,
  }))!.columns;
  const columnId = (name: string) => columns.find((other) => other.name === name)!.id;
  await mutate(page, "columns.move", {
    columnId: columnId("Cerrada"),
    afterColumnId: columnId("En progreso"),
  });
  await dialog.getByRole("button", { name: "Moverla" }).click();
  await expect(page.getByRole("region", { name: "Columna Hecho" })).toContainText("Pintar");
  // Hecha, ya no está bloqueada.
  await expect(card.getByText("Bloqueada por")).toHaveCount(0);

  // En la tarea sigue unida, sin candado.
  await page.goto(`/t/${paint.key}`);
  await expect(section.getByRole("link", { name: "Enlucir" })).toBeVisible();
  await expect(section.locator("svg.lucide-lock")).toHaveCount(0);
  await page.goto(here.url);

  // En la lista, con «Mover a».
  await expect(
    page.getByRole("article").filter({ hasText: "Recoger" }).getByText("Bloqueada por"),
  ).toHaveCount(0);
  await mutate(page, "dependencies.add", {
    taskId: third.taskId,
    otherTaskId: plaster.taskId,
    relation: "blocked_by",
  });
  await page.goto(`${here.url}?vista=lista`);
  const row = page.getByRole("row").filter({ hasText: "Recoger" });
  await expect(row.getByText(`Bloqueada por ${plaster.key}`)).toBeAttached();
  await row.getByRole("button", { name: `Mover ${third.key}` }).click();
  const mover = page.getByRole("dialog", { name: `Mover ${third.key}` });
  await mover.getByRole("radio", { name: "Hecho" }).check();
  await mover.getByRole("button", { name: "Mover", exact: true }).click();
  const ask = page.getByRole("dialog", { name: `${third.key} está bloqueada` });
  await ask.getByRole("button", { name: "No, dejarla" }).click();
  await expect(ask).toHaveCount(0);
  await expect(row.getByRole("button", { name: `Mover ${third.key}` })).toBeFocused();

  // Transferirla a una columna de hechas también pregunta; decir que no deja el diálogo abierto.
  await mutate(page, "boards.create", { projectId: here.projectId, name: "Otro" });
  await row.getByRole("button", { name: `Mover ${third.key}` }).click();
  await mover.getByRole("button", { name: "Otro tablero o proyecto…" }).click();
  const transfer = page.getByRole("dialog", { name: `Transferir ${third.key}` });
  await transfer.getByLabel("Columna").selectOption({ label: "Hecho" });
  const submit = transfer.getByRole("button", { name: "Transferir" });
  await submit.click();
  await clean(page);
  await ask.getByRole("button", { name: "No, dejarla" }).click();
  await expect(submit).toBeFocused();
  await transfer.getByRole("button", { name: "Cancelar" }).click();

  // En Mis tareas cuenta lo que la bloquea al enviar, no al abrir el diálogo.
  await mutate(page, "dependencies.remove", { taskId: third.taskId, otherTaskId: plaster.taskId });
  const { people } = await query<{ people: { userId: string }[] }>(page, "people.list", {
    workspaceId: here.workspaceId,
  });
  await mutate(page, "tasks.setAssignees", {
    taskId: third.taskId,
    userIds: people.map((person) => person.userId),
  });
  await page.goto("/me");
  await page.getByRole("button", { name: `Mover ${third.key}` }).click();
  await mover.getByRole("radio", { name: "Hecho" }).check();
  await mutate(page, "dependencies.add", {
    taskId: third.taskId,
    otherTaskId: plaster.taskId,
    relation: "blocked_by",
  });
  await expect(page.getByText(`Bloqueada por ${plaster.key}`)).toBeAttached();
  await mover.getByRole("button", { name: "Mover", exact: true }).click();
  await ask.getByRole("button", { name: "No, dejarla" }).click();
  await expect(page.getByRole("button", { name: `Mover ${third.key}` })).toBeFocused();

  // Reintentar tras un fallo cuenta con lo que la bloquea ahora, aunque al fallar no hubiera nada.
  await mutate(page, "dependencies.remove", { taskId: third.taskId, otherTaskId: plaster.taskId });
  await expect(page.getByText(`Bloqueada por ${plaster.key}`)).toHaveCount(0);
  await page.route("**/api/trpc/tasks.move**", (route) => route.abort());
  await page.getByRole("button", { name: `Mover ${third.key}` }).click();
  await mover.getByRole("radio", { name: "Hecho" }).check();
  await mover.getByRole("button", { name: "Mover", exact: true }).click();
  const again = page.getByRole("button", { name: "Reintentar" });
  await expect(again).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await mutate(page, "dependencies.add", {
    taskId: third.taskId,
    otherTaskId: plaster.taskId,
    relation: "blocked_by",
  });
  await again.click();
  await expect(ask.getByText(plaster.key)).toBeVisible();
  await ask.getByRole("button", { name: "No, dejarla" }).click();
  await expect(ask).toHaveCount(0);

  // Salir con el cambio en vuelo: no queda nada esperando una respuesta que ya nadie puede dar.
  let arrived = () => {};
  const inFlight = new Promise<void>((resolve) => (arrived = resolve));
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/trpc/tasks.move**", async (route) => {
    arrived();
    await held;
    await route.continue();
  });
  await page.goto(`${here.url}?vista=lista`);
  await row.getByRole("button", { name: `Mover ${third.key}` }).click();
  await mover.getByRole("radio", { name: "Hecho" }).check();
  await mover.getByRole("button", { name: "Mover", exact: true }).click();
  await inFlight;
  await page.getByRole("link", { name: "Mis tareas" }).first().click();
  await page.waitForURL(/\/me(\?|$)/);
  release();
  await page.unrouteAll({ behavior: "wait" });
  await page.getByRole("link", { name: "Recoger" }).click();
  await page.getByLabel("Columna", { exact: true }).selectOption({ label: "Hecho" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "No, dejarla" }).click();

  // Dos a la vez: se pregunta por las dos, una detrás de otra, y cada respuesta va a la suya.
  const columnOf = async (taskId: string) =>
    (
      await query<{ tasks: { id: string; columnId: string }[] }>(page, "tasks.list", {
        boardId: here.boardId,
      })
    ).tasks.find(({ id }) => id === taskId)!.columnId;
  await mutate(page, "tasks.move", { taskId: paint.taskId, columnId: columnId("En progreso") });
  await page.goto(`${here.url}?vista=lista`);
  let answerBoth = () => {};
  const lookedUp = new Promise<void>((resolve) => (answerBoth = resolve));
  await page.route("**/api/trpc/tasks.get**", async (route) => {
    await lookedUp;
    await route.continue();
  });
  for (const { key } of [third, paint]) {
    const rejected = page.waitForResponse((response) => response.url().includes("tasks.move"));
    await page.getByRole("button", { name: `Mover ${key}` }).click();
    const move = page.getByRole("dialog", { name: `Mover ${key}` });
    await move.getByRole("radio", { name: "Hecho" }).check();
    await move.getByRole("button", { name: "Mover", exact: true }).click();
    expect((await rejected).status()).toBe(409);
  }
  answerBoth();
  const either = page.getByRole("dialog", { name: "está bloqueada" });
  await expect(either).toHaveCount(1);
  const askedFirst = (await ask.count()) === 1 ? third : paint;
  await either.getByRole("button", { name: "No, dejarla" }).click();
  const askedLast = askedFirst === third ? paint : third;
  await page
    .getByRole("dialog", { name: `${askedLast.key} está bloqueada` })
    .getByRole("button", { name: "Moverla" })
    .click();
  await expect(either).toHaveCount(0);
  await expect.poll(() => columnOf(askedLast.taskId)).toBe(columnId("Hecho"));
  expect(await columnOf(askedFirst.taskId)).not.toBe(columnId("Hecho"));
  await page.unrouteAll({ behavior: "wait" });

  // Quitarla.
  await page.goto(`/t/${third.key}`);
  await section.getByRole("button", { name: `Quitar ${plaster.key}` }).click();
  await expect(section.getByRole("link", { name: "Enlucir" })).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
