// F3-T13, bitácora (FLUJO §21): la del workspace, la de un proyecto y la de una tarea, en vivo, con desde
// qué cliente, y «Observadas» en Mis tareas. activity.guest-sees-only-granted en pantalla. a11y.axe-pages de su página.
import type { Page } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { expect, test } from "./support/test";
import { overflow, smallTargets } from "./support/touch";
import { textOutsideCatalog } from "./support/visible-text";

const OWNER = "gervasia@foco.test";
const GUEST = "ruperta@foco.test";

const entries = (page: Page) => page.getByRole("list", { name: "Actividad" }).getByRole("listitem");

test("la actividad llega en vivo, y un guest solo ve la de lo suyo", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { slug, workspaceId, project, task } = await setUpBoard(page, OWNER, "GER");
  await mutate(page, "invitations.create", {
    workspaceId,
    email: GUEST,
    role: "guest",
    grant: { resourceType: "task", resourceId: task.taskId, level: "edit" },
  });
  const guest = await (await browser.newContext()).newPage();
  await guest.goto(await linkFromMailbox(guest, GUEST, "/invitacion/"));
  await signUp(guest, GUEST);
  await guest.goto(await linkFromMailbox(guest, GUEST, "/verificar?token="));
  await guest.getByRole("button", { name: "Confirmar mi email" }).click();
  await guest.waitForURL("**/invitacion/*");
  await guest.getByRole("button", { name: "Aceptar", exact: false }).click();
  await guest.waitForURL(`**/t/${task.key}`);

  await page.goto("/me");
  await page
    .getByRole("navigation", { name: "Navegación principal" })
    .getByRole("link", { name: "Actividad" })
    .click();
  await page.waitForURL(`**/w/${slug}/actividad`);
  await expect(entries(page).first()).toBeVisible();
  await expect(entries(page).filter({ hasText: "envió la tarea a la papelera" })).toContainText(
    "Descartada",
  );
  await mutate(guest, "comments.create", { taskId: task.taskId, bodyMd: "Hecho" });
  await expect(entries(page).first()).toContainText("ruperta comentó");
  await expect(entries(page).first().getByRole("link")).toHaveAttribute("href", `/t/${task.key}`);
  await mutate(guest, "tasks.update", { taskId: task.taskId, changes: { priority: "low" } });
  await expect(entries(page).first()).toContainText("ruperta cambió la tarea: prioridad");
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await violations(page), colorScheme).toEqual([]);
  }
  expect(await textOutsideCatalog(page)).toEqual([]);
  await page.setViewportSize({ width: 375, height: 740 });
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 720 });

  // En Mis tareas, entre las que observa: la creó, no la tiene asignada y otra persona la ha tocado.
  await mutate(page, "tasks.setAssignees", { taskId: task.taskId, userIds: [] });
  await page.goto("/me");
  const watched = page.getByRole("region", { name: "Observadas con actividad reciente" });
  await expect(watched.getByRole("listitem")).toHaveCount(1);
  await expect(watched).toContainText("ruperta cambió la tarea");
  await mutate(guest, "comments.create", { taskId: task.taskId, bodyMd: "Listo" });
  await expect(watched).toContainText("ruperta comentó");
  const fold = watched.getByRole("button", { name: "Observadas con actividad reciente" });
  await fold.press("Enter");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(watched.getByRole("listitem")).toHaveCount(0);
  await fold.press("Enter");
  await expect(watched.getByRole("listitem")).toHaveCount(1);
  expect(await violations(page)).toEqual([]);
  expect(await textOutsideCatalog(page)).toEqual([]);

  // La del proyecto, plegada.
  await page.goto(`/w/${slug}/p/${project.slug}`);
  await expect(entries(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Ver la actividad" }).click();
  await expect(entries(page).first()).toContainText("ruperta comentó");
  await expect(entries(page).filter({ hasText: "creó el workspace" })).toHaveCount(0);
  await page.getByRole("button", { name: "Ocultar la actividad" }).click();
  await expect(entries(page)).toHaveCount(0);

  // Un guest: la de su tarea sí; la del workspace no existe.
  await guest.goto(`/t/${task.key}`);
  await guest.getByRole("button", { name: "Ver la actividad" }).click();
  await expect(entries(guest).first()).toContainText("ruperta comentó");
  await expect(entries(guest).filter({ hasText: "Descartada" })).toHaveCount(0);
  expect(await textOutsideCatalog(guest)).toEqual([]);
  // Un archivo sin publicar solo sale en la suya, y al momento.
  await guest
    .locator('input[type="file"]')
    .last()
    .setInputFiles([{ name: "nota.txt", mimeType: "text/plain", buffer: Buffer.from("hola") }]);
  await expect(entries(guest).first()).toContainText("ruperta subió un archivo sin publicar");
  await page.goto(`/t/${task.key}`);
  await page.getByRole("button", { name: "Ver la actividad" }).click();
  await expect(entries(page).first()).toContainText("ruperta comentó");
  await expect(guest.getByRole("link", { name: "Actividad" })).toHaveCount(0);
  const missing = await guest.goto(`/w/${slug}/actividad`);
  expect(missing?.status()).toBe(404);
});
