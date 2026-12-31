// F3-T02, «Compartido conmigo» (FLUJO §16): un guest entra, ve lo compartido y nada más, sin controles
// por encima de su nivel. escalation.guest-task-grant-cannot-list-board y
// escalation.guest-comment-grant-cannot-edit-title, en la página y en la API.
import type { Page, Route } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { WEB_URL } from "./support/env";
import { expect, test } from "./support/test";
import { textOutsideCatalog } from "./support/visible-text";

const GUEST = "eufemia@foco.test";

/** a11y.axe-pages: en claro y en oscuro, y todo el texto del catálogo. */
async function check(page: Page, where: string) {
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await violations(page), `${where} (${colorScheme})`).toEqual([]);
  }
  expect(await textOutsideCatalog(page), where).toEqual([]);
}

test("un guest entra, ve lo compartido y nada más", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { url, workspaceId, boardId, task, add } = await setUpBoard(
    page,
    "casilda@foco.test",
    "CAS",
  );
  const other = await add("Otra del mismo tablero");
  const invite = (grant: object) =>
    mutate<{ invitationId?: string }>(page, "invitations.create", {
      workspaceId,
      email: GUEST,
      role: "guest",
      grant,
    });
  await invite({ resourceType: "task", resourceId: task.taskId, level: "comment" });

  // Acepta desde su invitación y llega a la tarea.
  const guest = await (await browser.newContext()).newPage();
  const invitation = await linkFromMailbox(guest, GUEST, "/invitacion/");
  await guest.goto(invitation);
  await signUp(guest, GUEST);
  await guest.goto(await linkFromMailbox(guest, GUEST, "/verificar?token="));
  await guest.getByRole("button", { name: "Confirmar mi email" }).click();
  await guest.waitForURL("**/invitacion/*");
  await guest.getByRole("button", { name: "Aceptar", exact: false }).click();
  await guest.waitForURL(`**/t/${task.key}`);
  const title = guest.getByRole("heading", { level: 1, name: /Un título largo/ });
  await expect(title).toBeVisible();

  // En vivo, aunque no pueda oír ni el tablero ni el workspace: la columna y los tags.
  const { columns } = await query<{ columns: { id: string; name: string }[] }>(page, "tasks.list", {
    boardId,
  });
  await mutate(page, "columns.rename", { columnId: columns[0]!.id, name: "Pendiente de Eufemia" });
  await expect(guest.getByText("Pendiente de Eufemia").first()).toBeVisible();
  const { tags } = await query<{ tags: { tagId: string }[] }>(page, "tasks.filters", { boardId });
  await mutate(page, "tags.rename", { tagId: tags[0]!.tagId, name: "sin prisa" });
  await expect(guest.getByText("sin prisa")).toBeVisible();

  // Sin controles por encima de `comment`: ocultos, no deshabilitados.
  await expect(guest.getByRole("button", { name: `Acciones de ${task.key}` })).toHaveCount(0);
  await expect(guest.locator("main :disabled, main [aria-disabled=true]")).toHaveCount(0);
  // El único campo es el de comentar.
  await expect(guest.locator("main").getByRole("textbox")).toHaveCount(1);
  await expect(guest.getByLabel("Escribe un comentario")).toBeVisible();
  await check(guest, "la tarea de un guest");
  const refused = await guest.request.post("/api/trpc/tasks.update", {
    headers: { origin: WEB_URL },
    data: { taskId: task.taskId, changes: { title: "Cambiado" } },
  });
  expect(refused.status()).toBe(403);
  await guest.reload();
  await expect(title).toBeVisible();

  // Ni el tablero, ni sus otras tareas.
  const input = encodeURIComponent(JSON.stringify({ boardId }));
  expect((await guest.request.get(`/api/trpc/tasks.list?input=${input}`)).status()).toBe(404);
  for (const path of [url, `/t/${other.key}`]) {
    expect((await guest.request.get(path)).status(), path).toBe(404);
  }

  // Su inicio es lo compartido, y ahí solo está la tarea.
  await guest.goto("/me");
  await guest.waitForURL("**/compartido");
  const main = guest.getByRole("main");
  await expect(main.getByRole("link")).toHaveCount(1);
  await expect(main.getByRole("link")).toContainText(task.key);
  await expect(main.getByText("Puedes ver y comentar", { exact: true })).toBeVisible();
  const nav = guest.getByRole("navigation", { name: "Navegación principal" });
  await expect(nav.getByRole("link", { name: "Compartido" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.getByRole("link", { name: "Mis tareas" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Ajustes del workspace" })).toHaveCount(0);

  // Ahora también el proyecto, para editar: la tarea hereda ese nivel.
  const { projects } = await query<{ projects: { projectId: string }[] }>(
    page,
    "workspaces.structure",
    { slug: new URL(url, WEB_URL).pathname.split("/")[2] },
  );
  await invite({ resourceType: "project", resourceId: projects[0]!.projectId, level: "edit" });
  // Sin recargar.
  await expect(main.getByText("Puedes ver, comentar y editar", { exact: true })).toHaveCount(2);
  await check(guest, "/compartido");

  // En el móvil, su navegación inferior; el proyecto lleva a su tablero, sin gestión de columnas.
  await guest.setViewportSize({ width: 375, height: 740 });
  const sections = guest.getByRole("navigation", { name: "Secciones" });
  await expect(sections.getByRole("link")).toHaveText([
    /^Compartido$/,
    /^Foco$/,
    /^Buscar$/,
    /^Avisos, \d+ sin leer/,
  ]);
  await check(guest, "/compartido en el móvil");
  await main.getByRole("link", { name: /Reforma/ }).click();
  await main.getByRole("link", { name: "Obra" }).click();
  await expect(guest.getByRole("region", { name: "Columnas del tablero" })).toBeVisible();
  await expect(
    guest.getByRole("button", { name: /Acciones de la columna|Nueva columna/ }),
  ).toHaveCount(0);
  await sections.getByRole("link", { name: "Compartido" }).click();
  await guest.waitForURL("**/compartido");

  // realtime.guest-hears-own-grants: el acceso cambia con la página ya pintada y antes de que escuche.
  const revoke = async (route: Route) => {
    const response = await route.fetch();
    const { people } = await query<{ people: { userId: string }[] }>(page, "grants.list", {
      resourceType: "task",
      resourceId: task.taskId,
    });
    await mutate(page, "grants.revoke", {
      resourceType: "task",
      resourceId: task.taskId,
      userId: people[0]!.userId,
    });
    await route.fulfill({ response });
  };
  await guest.route("**/compartido", revoke, { times: 1 });
  await guest.goto("/compartido");
  await expect(main.getByRole("link")).toHaveCount(1);
  await expect(main.getByRole("link", { name: /Reforma/ })).toBeVisible();

  // member.leave-workspace: se va del todo desde aquí y deja de llegar a lo que tenía.
  const project = (await main.getByRole("link", { name: /Reforma/ }).getAttribute("href"))!;
  expect((await guest.request.get(project)).status()).toBe(200);
  await main.getByRole("button", { name: /^Salir de .+ \(CAS\)$/ }).click();
  await expect(main.getByText("solo puedes volver con otra invitación")).toBeVisible();
  await check(guest, "salir desde /compartido");
  const yes = main.getByRole("button", { name: "Sí, salir" });
  // Con varias a la vez, el botón también dice de cuál.
  await expect(yes).toHaveAccessibleDescription(/\(CAS\)/);
  await yes.click();
  await expect(main.getByText("Aún no te han compartido nada.")).toBeVisible();
  await expect(main.getByRole("button", { name: /^Salir de/ })).toHaveCount(0);
  expect((await guest.request.get(project)).status()).toBe(404);
});
