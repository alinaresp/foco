// F3-T10, notificaciones (FLUJO §19): una mención sube el contador en vivo y llega por email, abrirla la
// deja leída, y lo que llega por email se elige por tipo. a11y.axe-pages de sus dos páginas.
import type { Page } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { expect, test } from "./support/test";
import { overflow, smallTargets } from "./support/touch";
import { textOutsideCatalog } from "./support/visible-text";

const OWNER = "eufrasia@foco.test";
const GUEST = "domitila@foco.test";

async function check(page: Page, where: string) {
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await violations(page), `${where} (${colorScheme})`).toEqual([]);
  }
  expect(await textOutsideCatalog(page), where).toEqual([]);
}
const bell = (page: Page) =>
  page.getByRole("navigation", { name: "Navegación principal" }).getByRole("link", {
    name: /^Notificaciones/,
  });

test("una mención llega a la campana en vivo y por email, y abrirla la deja leída", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { workspaceId, project, task } = await setUpBoard(page, OWNER, "EUF");
  const { taskId } = task;
  await mutate(page, "invitations.create", {
    workspaceId,
    email: GUEST,
    role: "guest",
    grant: { resourceType: "project", resourceId: project.projectId, level: "edit" },
  });
  const guest = await (await browser.newContext()).newPage();
  await guest.goto(await linkFromMailbox(guest, GUEST, "/invitacion/"));
  await signUp(guest, GUEST);
  await guest.goto(await linkFromMailbox(guest, GUEST, "/verificar?token="));
  await guest.getByRole("button", { name: "Confirmar mi email" }).click();
  await guest.waitForURL("**/invitacion/*");
  await guest.getByRole("button", { name: "Aceptar", exact: false }).click();
  await guest.waitForURL("**/compartido");

  await page.goto("/notificaciones");
  await expect(page.getByText("Aún no tienes notificaciones.")).toBeVisible();
  await expect(bell(page)).toHaveAccessibleName("Notificaciones");
  await check(page, "/notificaciones vacía");

  // Una mención y un cambio de columna de la tarea que creó, y que por eso observa.
  const people = await query<{ handle: string; userId: string }[]>(guest, "tasks.people", {
    taskId,
  });
  const owner = people.find(({ handle }) => handle.includes("eufrasia"))!;
  await mutate(guest, "comments.create", { taskId, bodyMd: `¿Lo ves, @${owner.handle}?` });
  await expect(bell(page)).toHaveAccessibleName("Notificaciones, 1 sin leer");
  const list = page.getByRole("list", { name: "Notificaciones" }).getByRole("listitem");
  await expect(list).toHaveCount(1);
  await expect(list.first()).toContainText("domitila te mencionó");
  const { options } = await query<{
    options: { columns: { columnId: string; name: string }[] };
  }>(guest, "tasks.get", { taskId });
  const next = options.columns[1]!;
  await mutate(guest, "tasks.move", { taskId, columnId: next.columnId });
  await expect(list).toHaveCount(2);
  await expect(list.first()).toContainText(`domitila movió una tarea que observas a ${next.name}`);
  await expect(bell(page)).toHaveAccessibleName("Notificaciones, 2 sin leer");
  await check(page, "/notificaciones");
  await page.setViewportSize({ width: 375, height: 740 });
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Notificaciones, 2 sin leer" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });

  // Una a una: el foco se queda en su aviso.
  await list
    .first()
    .getByRole("button", { name: /^Marcar como leída/ })
    .click();
  await expect(bell(page)).toHaveAccessibleName("Notificaciones, 1 sin leer");
  await expect(list.first().getByRole("link")).toBeFocused();
  // Abrir la otra la deja leída.
  await list.last().getByRole("link").click();
  await page.waitForURL(`**/t/${task.key}`);
  await expect(bell(page)).toHaveAccessibleName("Notificaciones");

  // El email de la mención lleva a la tarea y a elegir qué llega; el del cambio de columna no se manda.
  const mail = await browser.newContext();
  const mailbox = await mail.newPage();
  expect(await linkFromMailbox(mailbox, OWNER, `/t/${task.key}`)).toContain(`/t/${task.key}`);
  expect(await linkFromMailbox(mailbox, OWNER, "/ajustes/notificaciones")).toContain("/ajustes/");
  await expect(mailbox.getByText(/te mencionó en EUF-1/)).toHaveCount(1);
  await expect(mailbox.getByText(/cambió de columna EUF-1/)).toHaveCount(0);

  // Dejar de observarla: el siguiente cambio de columna ya no avisa, y una mención sí.
  const watch = page.getByRole("button", { name: "Dejar de observar" });
  await watch.click();
  await expect(page.getByRole("button", { name: "Observar", exact: true })).toBeVisible();
  await expect
    .poll(async () => (await query<{ watching: boolean }>(page, "tasks.get", { taskId })).watching)
    .toBe(false);
  await mutate(guest, "tasks.move", { taskId, columnId: options.columns[0]!.columnId });
  await mutate(guest, "comments.create", { taskId, bodyMd: `Otra, @${owner.handle}` });
  await expect(bell(page)).toHaveAccessibleName("Notificaciones, 1 sin leer");
  await bell(page).click();
  await page.waitForURL("**/notificaciones");
  await expect(list).toHaveCount(3);
  await page.getByRole("button", { name: "Marcar todas como leídas" }).click();
  await expect(bell(page)).toHaveAccessibleName("Notificaciones");
  await expect(list.getByRole("button")).toHaveCount(0);

  // La invitada tiene la suya abajo en el móvil: el proyecto que le compartieron.
  await guest.setViewportSize({ width: 375, height: 740 });
  const notices = guest
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("link", { name: /^Avisos/ });
  await notices.click();
  await guest.waitForURL("**/notificaciones");
  await expect(notices).toHaveAttribute("aria-current", "page");
  await check(guest, "/notificaciones de una invitada en el móvil");
});

test("qué llega por email se elige por tipo y se conserva", async ({ page }) => {
  await setUpBoard(page, "leovigilda@foco.test", "LEV");
  await page.goto("/ajustes/notificaciones");
  const kind = (name: string) => page.getByRole("checkbox", { name });
  await expect(kind("Te mencionan en un comentario")).toBeChecked();
  await expect(kind("Te asignan una tarea")).toBeChecked();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await check(page, "/ajustes/notificaciones");
  await page.setViewportSize({ width: 375, height: 740 });
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);
  await kind("Te asignan una tarea").uncheck();
  await kind("Te comparten un proyecto o una tarea").check();
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Ajustes guardados.")).toBeVisible();
  await page.reload();
  await expect(kind("Te asignan una tarea")).not.toBeChecked();
  await expect(kind("Te comparten un proyecto o una tarea")).toBeChecked();
});
