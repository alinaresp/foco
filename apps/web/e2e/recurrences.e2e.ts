// Repetir una tarea (FLUJO §23): se elige cada cuánto, al terminarla sale la siguiente, que es la que se repite, y se
// deja de repetir. Quien solo lee lo ve sin poder cambiarlo.
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { expect, test } from "./support/test";
import { overflow, smallTargets } from "./support/touch";
import { textOutsideCatalog } from "./support/visible-text";

const OWNER = "emerenciana@foco.test";

test("al terminar una que se repite sale la siguiente", async ({ page }) => {
  test.setTimeout(120_000);
  const { boardId, task } = await setUpBoard(page, OWNER, "EME");
  const { taskId, key } = task;
  await mutate(page, "tasks.update", { taskId, changes: { dueDate: "2026-01-05" } });
  await page.goto(`/t/${key}`);
  const section = page.getByRole("region", { name: "Repetición" });
  await section.getByRole("button", { name: "Repetir", exact: true }).click();
  await expect(section.getByLabel("Se repite por")).toBeFocused();
  // Un intervalo que no vale se dice y no se guarda.
  await section.getByLabel("Cada cuántos").fill("0");
  await section.getByRole("button", { name: "Guardar repetición" }).click();
  await expect(section.getByText("Escribe un número del 1 al 99.")).toBeVisible();
  await expect(section.getByLabel("Cada cuántos")).toBeFocused();
  await section.getByLabel("Cada cuántos").fill("2");
  await section.getByLabel("lunes").check();
  await section.getByLabel("jueves").check();
  expect(await textOutsideCatalog(page)).toEqual([]);
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await violations(page), colorScheme).toEqual([]);
  }
  await page.setViewportSize({ width: 375, height: 3000 });
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await section.getByRole("button", { name: "Guardar repetición" }).click();
  await expect(section).toContainText("Cada 2 semanas");
  await expect(section).toContainText("Días: lunes y jueves");
  await expect(section).toContainText("Al terminar esta se crea la siguiente");
  await expect(section.getByRole("button", { name: "Cambiar la repetición" })).toBeFocused();
  expect(await textOutsideCatalog(page)).toEqual([]);

  // Cambiarla a cada mes.
  await section.getByRole("button", { name: "Cambiar la repetición" }).click();
  await expect(section.getByLabel("jueves")).toBeChecked();
  await section.getByLabel("Se repite por").selectOption({ label: "Meses" });
  await section.getByLabel("Cada cuántos").fill("1");
  await section.getByLabel("Qué día del mes").selectOption({ label: "El último" });
  await section.getByRole("button", { name: "Guardar repetición" }).click();
  await expect(section).toContainText("Cada mes");
  await expect(section).toContainText("Último día del mes");

  // Al terminarla, la siguiente sale sola, y esta deja de repetirse sin recargar.
  await page.getByLabel("Columna").selectOption({ label: "Hecho" });
  await expect(section.getByRole("button", { name: "Repetir", exact: true })).toBeVisible({
    timeout: 25_000,
  });
  await page.getByRole("button", { name: "Ver la actividad" }).click();
  await expect(page.getByText("creó la siguiente tarea")).toBeVisible();
  interface Card {
    key: string;
    title: string;
  }
  const { tasks } = await query<{ tasks: Card[] }>(page, "tasks.list", { boardId });
  const { title } = tasks.find((one) => one.key === key)!;
  const next = tasks.find((one) => one.title === title && one.key !== key)!;
  await page.goto(`/t/${next.key}`);
  await expect(section).toContainText("Último día del mes");
  await section.getByRole("button", { name: "Dejar de repetir" }).click();
  await expect(section.getByRole("button", { name: "Repetir", exact: true })).toBeFocused();
  await expect(section).not.toContainText("Último día del mes");
});
