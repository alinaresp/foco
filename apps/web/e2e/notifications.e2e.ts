// F3-T10, notificaciones (FLUJO §19): una mención sube el contador en vivo y llega por email, abrirla la
// deja leída, y lo que llega por email se elige por tipo. a11y.axe-pages de sus dos páginas.
import type { Browser, Page } from "@playwright/test";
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

/** Acepta la invitación que le llegó por email, en su propio navegador. */
async function join(browser: Browser, email: string): Promise<Page> {
  const guest = await (await browser.newContext()).newPage();
  await guest.goto(await linkFromMailbox(guest, email, "/invitacion/"));
  await signUp(guest, email);
  await guest.goto(await linkFromMailbox(guest, email, "/verificar?token="));
  await guest.getByRole("button", { name: "Confirmar mi email" }).click();
  await guest.waitForURL("**/invitacion/*");
  await guest.getByRole("button", { name: "Aceptar", exact: false }).click();
  // A lo compartido o, si es una sola tarea, a ella.
  await guest.waitForURL(/\/(compartido|t\/[^/]+)$/);
  return guest;
}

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
  const guest = await join(browser, GUEST);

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

  // Antes de abrirla: ya leída, no se mandaría. El email de la mención lleva a la tarea y a elegir qué llega; el del cambio de columna no se manda.
  const mail = await browser.newContext();
  const mailbox = await mail.newPage();
  expect(await linkFromMailbox(mailbox, OWNER, `/t/${task.key}`)).toContain(`/t/${task.key}`);
  expect(await linkFromMailbox(mailbox, OWNER, "/ajustes/notificaciones")).toContain("/ajustes/");
  await expect(mailbox.getByText(/te mencionó en EUF-1/)).toHaveCount(1);
  await expect(mailbox.getByText(/cambió de columna EUF-1/)).toHaveCount(0);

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

  // Con lo que se ve leído y algo más antiguo sin leer, se pueden marcar todas.
  await mutate(guest, "comments.create", { taskId, bodyMd: `Y otra, @${owner.handle}` });
  await expect(list).toHaveCount(4);
  const markAll = page.getByRole("button", { name: "Marcar todas como leídas" });
  await page.route("**/api/trpc/*notifications.list*", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll('"read":false', '"read":true');
    await route.fulfill({ response, body });
  });
  await page.reload();
  await expect(list.getByRole("button")).toHaveCount(0);
  await expect(bell(page)).toHaveAccessibleName("Notificaciones, 1 sin leer");
  await expect(markAll).toHaveAttribute("aria-disabled", "false");
  await markAll.click();
  await expect(bell(page)).toHaveAccessibleName("Notificaciones");
  await expect(markAll).toHaveAttribute("aria-disabled", "true");
  await page.unrouteAll({ behavior: "wait" });

  // Lo que se borra o va a la papelera se lleva su aviso, también del contador, sin recargar.
  const { commentId } = await mutate<{ commentId: string }>(guest, "comments.create", {
    taskId,
    bodyMd: `Me equivoqué, @${owner.handle}`,
  });
  await expect(list).toHaveCount(5);
  await expect(bell(page)).toHaveAccessibleName("Notificaciones, 1 sin leer");
  await mutate(guest, "comments.delete", { taskId, commentId });
  await expect(list).toHaveCount(4);
  await expect(bell(page)).toHaveAccessibleName("Notificaciones");
  await mutate(page, "tasks.trash", { taskId });
  await expect(page.getByText("Aún no tienes notificaciones.")).toBeVisible();
  await mutate(page, "tasks.restore", { taskId });
  await expect(list).toHaveCount(4);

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

// Quien solo tiene una tarea no oye su tablero ni su proyecto: se entera por el canal de su cuenta.
test("notifications.guest-notice-hides-live: a quien solo tiene la tarea también se le quita", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { workspaceId, task } = await setUpBoard(page, "rosaura@foco.test", "ROS");
  const { taskId } = task;
  await mutate(page, "invitations.create", {
    workspaceId,
    email: "belinda@foco.test",
    role: "guest",
    grant: { resourceType: "task", resourceId: taskId, level: "comment" },
  });
  const guest = await join(browser, "belinda@foco.test");
  const people = await query<{ handle: string }[]>(page, "tasks.people", { taskId });
  const { handle } = people.find((one) => one.handle.includes("belinda"))!;
  const mention = (bodyMd: string) =>
    mutate<{ commentId: string }>(page, "comments.create", { taskId, bodyMd });
  await guest.goto("/notificaciones");
  await mention(`Mira esto, @${handle}`);
  const { commentId } = await mention(`Y esto, @${handle}`);
  const list = guest
    .getByRole("list", { name: "Notificaciones" })
    .getByRole("listitem")
    .filter({ hasText: "te mencionó" });
  await expect(list).toHaveCount(2);
  await expect(bell(guest)).toHaveAccessibleName("Notificaciones, 2 sin leer");

  await mutate(page, "comments.delete", { taskId, commentId });
  await expect(list).toHaveCount(1);
  await expect(bell(guest)).toHaveAccessibleName("Notificaciones, 1 sin leer");
  await mutate(page, "tasks.trash", { taskId });
  await expect(list).toHaveCount(0);
  await expect(bell(guest)).toHaveAccessibleName("Notificaciones");
  await mutate(page, "tasks.restore", { taskId });
  await expect(list).toHaveCount(1);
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

  // Lo que se guarda en otra pestaña llega a esta, sin perder lo que se está tocando.
  await kind("Te asignan una tarea").check();
  await mutate(page, "notifications.updateSettings", { mention: false, shared: false });
  await expect(kind("Te mencionan en un comentario")).not.toBeChecked();
  await expect(kind("Te comparten un proyecto o una tarea")).not.toBeChecked();
  await expect(kind("Te asignan una tarea")).toBeChecked();
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Ajustes guardados.")).toBeVisible();
  expect(await query(page, "notifications.settings")).toMatchObject({
    mention: false,
    shared: false,
    assignment: true,
  });

  // Si la respuesta tarda y otra pestaña guarda después, vale lo último.
  const answer = Promise.withResolvers<void>();
  const stored = Promise.withResolvers<void>();
  await page.route("**/api/trpc/notifications.updateSettings**", async (route) => {
    const response = await route.fetch();
    stored.resolve();
    await answer.promise;
    await route.fulfill({ response });
  });
  await kind("Te asignan una tarea").uncheck();
  await page.getByRole("button", { name: "Guardar" }).click();
  await stored.promise;
  await mutate(page, "notifications.updateSettings", { mention: true });
  await expect(kind("Te mencionan en un comentario")).toBeChecked();
  answer.resolve();
  await expect(page.getByText("Ajustes guardados.")).toBeVisible();
  await expect(kind("Te mencionan en un comentario")).toBeChecked();
  await expect(kind("Te asignan una tarea")).not.toBeChecked();
  await page.unrouteAll({ behavior: "wait" });

  // Al volver a la pestaña se vuelve a contar: lo que pasa en otro workspace no se oye desde este.
  const counted = page.waitForRequest(/notifications\.unread/);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await counted;
});
