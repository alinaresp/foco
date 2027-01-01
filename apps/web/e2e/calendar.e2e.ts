// Calendario (FLUJO §24): las tareas el día que vencen, por mes y por semana, y en móvil una agenda.
// Arrastrar cambia la fecha; si no se guarda, la tarea vuelve a su día. calendar.drag-without-permission:
// con solo `view` nada se arrastra, y con un permiso perdido a media página el servidor lo rechaza.
// trash.hidden-everywhere y a11y.axe-pages, también aquí.
import type { Page, Request } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { WEB_URL } from "./support/env";
import { sql } from "./support/sql";
import { expect, test } from "./support/test";
import { overflow, smallTargets } from "./support/touch";
import { textOutsideCatalog } from "./support/visible-text";

const calendar = (page: Page) => page.getByRole("region", { name: "Calendario del tablero" });
const cell = (page: Page, day: string) => calendar(page).locator(`[data-date="${day}"]`).last();
const task = (page: Page, title: string) =>
  calendar(page).getByRole("link", { name: title }).first();
/** El día en el que está, por su sitio en la pantalla. */
const isOn = (page: Page, title: string, day: string) =>
  expect(async () => {
    const [inside, box] = await Promise.all([
      task(page, title).boundingBox(),
      cell(page, day).boundingBox(),
    ]);
    const [x, y] = [inside!.x + inside!.width / 2, inside!.y + inside!.height / 2];
    expect(x > box!.x && x < box!.x + box!.width, `${title}: columna`).toBe(true);
    expect(y > box!.y && y < box!.y + box!.height, `${title}: fila`).toBe(true);
  }).toPass({ timeout: 10_000 });
async function drag(page: Page, title: string, day: string) {
  const from = (await task(page, title).boundingBox())!;
  const to = (await cell(page, day).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
}
/** Espera a que no quede ninguna petición a medias durante medio segundo. Al cortar la red, una relectura en
 * marcha falla y su aviso mueve las filas del calendario bajo el ratón. */
function watchRequests(page: Page): () => Promise<void> {
  const pending = new Set<Request>();
  let last = Date.now();
  page.on("request", (request) => {
    if (request.url().includes("/api/trpc/")) pending.add(request);
  });
  const done = (request: Request) => {
    if (pending.delete(request)) last = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return () => expect.poll(() => pending.size === 0 && Date.now() - last > 500).toBe(true);
}
const toast = (page: Page, text: string) => page.locator("output li").filter({ hasText: text });

// Un control que no aparece falla pronto, no al acabarse el tiempo del test.
test.use({ actionTimeout: 10_000 });

test("ver el mes y la semana, y cambiar fechas arrastrando", async ({ page }) => {
  test.setTimeout(120_000);
  const board = await setUpBoard(page, "eustaquia@foco.test", "EUS");
  const { add, url } = board;
  const quiet = watchRequests(page);
  const wall = await add("Tabique", { dueDate: "2027-03-10", dueTime: "09:30" });
  await add("Zócalo", { startDate: "2027-03-09", dueDate: "2027-03-11" });
  await add("Remate", { parentId: wall.taskId, dueDate: "2027-03-24" });
  const gone = await add("Tirada", { dueDate: "2027-03-10" });
  await mutate(page, "tasks.trash", { taskId: gone.taskId });
  const dueOf = async () =>
    await query<{ dueDate: string; dueTime: string }>(page, "tasks.get", { taskId: wall.taskId });

  await test.step("se llega desde el tablero, y se va de mes en mes", async () => {
    await page.goto(url);
    await page.getByRole("link", { name: "Calendario" }).click();
    await page.waitForURL("**?vista=calendario");
    await expect(calendar(page)).toBeVisible();
    await page.goto(`${url}?vista=calendario&dia=2027-02-15`);
    await expect(calendar(page).getByRole("heading", { name: "febrero de 2027" })).toBeVisible();
    await expect(task(page, "Tabique")).toBeVisible();
    await page.getByRole("button", { name: "Ir adelante en el calendario" }).click();
    await page.waitForURL("**dia=2027-03-01");
    await expect(calendar(page).getByRole("heading", { name: "marzo de 2027" })).toBeVisible();
    // Las subtareas también; lo de la papelera, no.
    await isOn(page, "Remate", "2027-03-24");
    await expect(calendar(page).getByText("Tirada")).toHaveCount(0);
  });

  await test.step("arrastrar cambia el día y conserva la hora", async () => {
    await isOn(page, "Tabique", "2027-03-10");
    await drag(page, "Tabique", "2027-03-17");
    await isOn(page, "Tabique", "2027-03-17");
    await expect(page.locator("output").filter({ has: page.locator("ul") })).toContainText(
      `${wall.key} vence ahora el 17 mar · 09:30`,
    );
    expect(await dueOf()).toMatchObject({ dueDate: "2027-03-17", dueTime: "09:30" });
    await page.reload();
    await isOn(page, "Tabique", "2027-03-17");
    expect(new URL(page.url()).pathname).toBe(url);
  });

  await test.step("si no se guarda vuelve a su día, y se puede reintentar", async () => {
    await page.route("**/api/trpc/tasks.update*", (route) =>
      route.fulfill({ status: 500, body: "fallo" }),
    );
    await drag(page, "Tabique", "2027-03-19");
    const failed = toast(page, "ha vuelto a su día");
    await expect(failed).toBeVisible();
    await isOn(page, "Tabique", "2027-03-17");
    await page.unroute("**/api/trpc/tasks.update*");
    await failed.getByRole("button", { name: "Reintentar" }).click();
    await isOn(page, "Tabique", "2027-03-19");
    await expect.poll(async () => (await dueOf()).dueDate).toBe("2027-03-19");
    // Sin red, lo mismo: no se queda esperando a que vuelva.
    await quiet();
    await page.context().setOffline(true);
    await drag(page, "Tabique", "2027-03-25");
    await expect(failed).toBeVisible();
    await isOn(page, "Tabique", "2027-03-19");
    await page.context().setOffline(false);
    await quiet();
    await expect(calendar(page).getByRole("alert")).toHaveCount(0);
    // Otra persona cambia el tablero a mitad del arrastre: se suelta y se guarda igual.
    const from = (await task(page, "Tabique").boundingBox())!;
    const to = (await cell(page, "2027-03-25").boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await add("Recién llegada", { dueDate: "2027-03-30" });
    await expect(task(page, "Recién llegada")).toBeVisible();
    await page.mouse.up();
    await expect.poll(async () => (await dueOf()).dueDate).toBe("2027-03-25");
    await isOn(page, "Tabique", "2027-03-25");
    await drag(page, "Tabique", "2027-03-19");
    await expect.poll(async () => (await dueOf()).dueDate).toBe("2027-03-19");
    // Antes de empezar, no: se dice por qué.
    await drag(page, "Zócalo", "2027-03-03");
    await expect(toast(page, "no puede vencer antes de empezar")).toBeVisible();
    await isOn(page, "Zócalo", "2027-03-11");
  });

  await test.step("un día con muchas dice cuántas faltan y las enseña", async () => {
    for (const title of ["Uno", "Dos", "Tres", "Cuatro", "Cinco"]) {
      await add(title, { dueDate: "2027-03-31" });
    }
    await calendar(page).getByText("y 2 tareas más").click();
    const day = page.getByRole("dialog");
    await expect(day.getByRole("link", { name: "Cinco" })).toBeVisible();
    expect(await textOutsideCatalog(page)).toEqual([]);
    expect(await violations(page)).toEqual([]);
    await day.getByRole("button", { name: "Cerrar" }).click();
    await expect(day).toHaveCount(0);
  });

  await test.step("a11y.axe-pages, mes y semana, en claro y en oscuro", async () => {
    for (const scale of ["Mes", "Semana"]) {
      await page.getByRole("button", { name: scale, exact: true }).click();
      await expect(page.getByRole("button", { name: scale, exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
        expect(await violations(page), `${scale}, ${colorScheme}`).toEqual([]);
      }
      expect(await textOutsideCatalog(page), scale).toEqual([]);
    }
    await expect(page).toHaveURL(/escala=semana/);
  });

  await test.step("abrir una tarea y cerrarla deja el calendario donde estaba", async () => {
    await page.goto(`${url}?vista=calendario&dia=2027-03-01`);
    await task(page, "Tabique").click();
    await page.waitForURL("**/t/**");
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("heading", { name: "Tabique" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.waitForURL("**?vista=calendario&dia=2027-03-01");
    await isOn(page, "Tabique", "2027-03-19");
    // Lo que cambia otra persona llega solo.
    await mutate(page, "tasks.update", {
      taskId: wall.taskId,
      changes: { dueDate: "2027-03-22" },
    });
    await isOn(page, "Tabique", "2027-03-22");
  });

  await test.step("en móvil, una agenda con los días del mes", async () => {
    // Alta: así ningún enlace queda a medias bajo la barra inferior al medirlo.
    await page.setViewportSize({ width: 375, height: 1400 });
    await page.goto(url);
    await page.getByRole("link", { name: "Calendario" }).click();
    await page.waitForURL("**?vista=calendario");
    await page.goto(`${url}?vista=calendario&dia=2027-08-01`);
    await expect(calendar(page).getByText("No vence ninguna tarea en estas fechas.")).toBeVisible();
    await page.goto(`${url}?vista=calendario&dia=2027-03-01`);
    const day = calendar(page).locator("section").filter({ hasText: "lunes, 22 de marzo" });
    await expect(day.getByRole("link", { name: "Tabique" })).toBeVisible();
    await expect(calendar(page).locator("[data-date]")).toHaveCount(0);
    expect(await overflow(page)).toBe(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await violations(page)).toEqual([]);
    expect(await textOutsideCatalog(page)).toEqual([]);
  });
});

test("calendar.drag-without-permission", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const { add, url, workspaceId, project } = await setUpBoard(page, "calixta@foco.test", "CAL");
  const { taskId } = await add("Fachada", { dueDate: "2027-03-10" });
  const guest = await (await browser.newContext()).newPage();
  // Sin tiempo real: su página no se entera de que ha perdido el permiso.
  await guest.routeWebSocket(/\/ws$/, () => undefined);
  const { invitationId } = await mutate<{ invitationId: string }>(page, "invitations.create", {
    workspaceId,
    email: "fachada@foco.test",
    role: "guest",
    grant: { resourceType: "project", resourceId: project.projectId, level: "edit" },
  });
  await signUp(guest, "fachada@foco.test");
  await guest.goto(await linkFromMailbox(guest, "fachada@foco.test", "/verificar?token="));
  await guest.getByRole("button", { name: "Confirmar mi email" }).click();
  await expect
    .poll(async () => (await guest.request.get("/api/auth/get-session")).text())
    .toContain("fachada");
  await mutate(guest, "invitations.accept", { invitationId });
  const march = `${url}?vista=calendario&dia=2027-03-01`;
  await guest.goto(march);
  await drag(guest, "Fachada", "2027-03-12");
  await isOn(guest, "Fachada", "2027-03-12");
  const due = async () => (await query<{ dueDate: string }>(page, "tasks.get", { taskId })).dueDate;
  await expect.poll(due).toBe("2027-03-12");

  sql(`UPDATE grants SET level = 'view' WHERE resource_id = '${project.projectId}'`);
  await drag(guest, "Fachada", "2027-03-16");
  await expect(toast(guest, "ha vuelto a su día")).toBeVisible();
  await isOn(guest, "Fachada", "2027-03-12");

  // Con la página ya al día, ni se intenta.
  let updates = 0;
  guest.on("request", (request) => {
    if (request.url().includes("tasks.update")) updates += 1;
  });
  await guest.goto(march);
  await isOn(guest, "Fachada", "2027-03-12");
  await drag(guest, "Fachada", "2027-03-16");
  await isOn(guest, "Fachada", "2027-03-12");
  expect(updates).toBe(0);
  const direct = await guest.request.post("/api/trpc/tasks.update", {
    headers: { origin: WEB_URL },
    data: { taskId, changes: { dueDate: "2027-03-16" } },
  });
  expect(direct.status()).toBe(403);
  expect(await due()).toBe("2027-03-12");
});
