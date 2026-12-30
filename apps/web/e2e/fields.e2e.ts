// Campos personalizados (FLUJO §23): se definen en el proyecto, se rellenan en la tarea y se ven como
// columnas de la lista. xss.title-rendered-as-text: el nombre de un campo o de una opción y su valor,
// con HTML, se ven como texto. Los de otro proyecto, tras un botón y sin poder cambiarlos (DP-24).
import type { Page } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { expect, test } from "./support/test";
import { textOutsideCatalog } from "./support/visible-text";

const XSS = `<img src=x onerror="window.__xss=1">`;

async function setUp(page: Page) {
  const email = "genoveva@foco.test";
  await signUp(page, email);
  await page.goto(await linkFromMailbox(page, email, "/verificar?token="));
  await page.getByRole("button", { name: "Confirmar mi email" }).click();
  await page.waitForURL("**/w/nuevo");
  await mutate(page, "workspaces.create", { name: "Campos", key: "CAM" });
  const mine = await query<{ workspaceId: string; key: string; slug: string }[]>(
    page,
    "workspaces.list",
  );
  const { workspaceId, slug } = mine.find((other) => other.key === "CAM")!;
  const place = async (name: string) => {
    const project = await mutate<{ projectId: string; slug: string }>(page, "projects.create", {
      workspaceId,
      name,
    });
    const board = await mutate<{ boardId: string; slug: string }>(page, "boards.create", {
      projectId: project.projectId,
      name: "Sprint",
    });
    return { ...board, url: `/w/${slug}/p/${project.slug}/b/${board.slug}` };
  };
  return { casa: await place("Casa"), obra: await place("Obra") };
}

const noImages = async (page: Page) => {
  await expect(page.locator("img[src='x']")).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined();
};

async function clean(page: Page) {
  expect(await textOutsideCatalog(page)).toEqual([]);
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await violations(page), colorScheme).toEqual([]);
  }
}

test("campos personalizados: definirlos, rellenarlos, verlos en la lista y tras transferir", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  const { casa, obra } = await setUp(page);
  const { taskId, key } = await mutate<{ taskId: string; key: string }>(page, "tasks.create", {
    boardId: casa.boardId,
    title: "Pintar",
  });

  // Definirlos, desde las acciones del proyecto.
  await page.goto(`${casa.url}?vista=lista`);
  await page.getByRole("button", { name: "Acciones de Casa" }).click();
  await page.getByRole("button", { name: "Campos personalizados" }).click();
  const dialog = page.getByRole("dialog", { name: "Campos personalizados de Casa" });
  const form = dialog.getByRole("form", { name: "Nuevo campo" });
  const define = async (name: string, type: string, options?: string) => {
    await form.getByLabel("Nombre").fill(name);
    await form.getByLabel("Tipo").selectOption({ label: type });
    if (options !== undefined) {
      await form.getByLabel("Opciones, una por línea").fill(options);
    }
    await form.getByRole("button", { name: "Crear campo" }).click();
    await expect(form.getByLabel("Nombre")).toHaveValue("");
    await expect(dialog.getByRole("button", { name: `Borrar el campo ${name}` })).toBeVisible();
  };
  await define(XSS, "Texto");
  await define("Coste", "Número");
  await define("Entrega", "Fecha");
  await define("Urge", "Casilla");
  await define("Fase", "Lista", `Idea\n${XSS}\n\nObra`);
  await form.getByLabel("Tipo").selectOption({ label: "Número" });
  await form.getByLabel("Nombre").fill("coste");
  await form.getByRole("button", { name: "Crear campo" }).click();
  await expect(dialog.getByText("Ya hay un campo con ese nombre")).toBeVisible();
  // Con algo escrito, Escape pregunta antes de cerrar.
  await page.keyboard.press("Escape");
  await expect(dialog.getByText("Hay cambios sin guardar.")).toBeVisible();
  await dialog.getByRole("button", { name: "Seguir editando" }).click();
  await form.getByLabel("Nombre").fill("");
  await dialog.getByRole("button", { name: "Borrar la opción Obra" }).click();
  const keep = dialog.getByRole("button", { name: "No, mantener" });
  await expect(keep).toBeFocused();
  // Escape responde que no y deja el diálogo abierto.
  await page.keyboard.press("Escape");
  await expect(keep).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Borrar la opción Obra" })).toBeFocused();
  await dialog.getByRole("button", { name: "Borrar la opción Obra" }).click();
  await dialog.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(dialog.getByRole("button", { name: "Borrar la opción Obra" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Renombrar la opción Idea" }).click();
  await dialog.getByLabel("Nombre de la opción").fill("Boceto");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog.getByRole("button", { name: "Renombrar la opción Boceto" })).toBeFocused();
  await noImages(page);
  await clean(page);
  await dialog.getByRole("button", { name: "Cerrar" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Acciones de Casa" })).toBeFocused();

  // Rellenarlos en la tarea.
  await page.goto(`/t/${key}`);
  const fields = page.getByRole("region", { name: "Campos personalizados" });
  await fields.getByLabel(XSS, { exact: true }).fill(XSS);
  await fields.getByRole("button", { name: `Guardar ${XSS}` }).click();
  await expect(fields.getByRole("button", { name: `Guardar ${XSS}` })).toHaveCount(0);
  await expect(fields.getByLabel(XSS, { exact: true })).toHaveValue(XSS);
  await fields.getByLabel("Coste", { exact: true }).fill("1.000");
  await fields.getByRole("button", { name: "Guardar Coste" }).click();
  await expect(fields.getByText("Escribe un número")).toBeVisible();
  await fields.getByLabel("Coste", { exact: true }).fill("1250,5");
  await fields.getByRole("button", { name: "Guardar Coste" }).click();
  await expect(fields.getByRole("button", { name: "Guardar Coste" })).toHaveCount(0);
  await fields.getByLabel("Entrega", { exact: true }).fill("2031-05-09");
  await fields.getByRole("button", { name: "Guardar Entrega" }).click();
  await expect(fields.getByRole("button", { name: "Guardar Entrega" })).toHaveCount(0);
  // Una casilla sin marcar no es una sin valor: se puede volver a dejar así.
  const urge = fields.getByLabel("Urge", { exact: true });
  const clear = fields.getByRole("button", { name: "Dejar sin valor Urge" });
  await expect(clear).toHaveCount(0);
  await urge.check();
  await expect(clear).toBeVisible();
  await urge.uncheck();
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(urge).toBeFocused();
  const stored = async () => {
    const task = await query<{ fields: { name: string; value: unknown }[] }>(page, "tasks.get", {
      taskId,
    });
    return task.fields.map(({ name, value }) => (name === "Fase" ? typeof value : value));
  };
  await expect.poll(async () => (await stored())[3]).toBeNull();
  // Cambiar de idea mientras se guarda: queda lo último.
  await page.route("**/api/trpc/fields.set*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await urge.click();
  await urge.click();
  await expect(urge).not.toBeChecked();
  // Antes pasa por «sí», del primer clic.
  await expect.poll(async () => (await stored())[3]).toBe(false);
  await page.unrouteAll({ behavior: "wait" });
  await urge.check();
  await fields.getByLabel("Fase", { exact: true }).selectOption({ label: XSS });
  await expect.poll(stored).toEqual([XSS, 1250.5, "2031-05-09", true, "string"]);
  await noImages(page);
  await clean(page);

  // Como columnas de la lista: los tres primeros y, después, los que se elijan; la elección, en la URL.
  await page.goto(`${casa.url}?vista=lista`);
  const table = page.getByRole("table", { name: "Lista de tareas" });
  await expect(table.getByRole("columnheader", { name: XSS })).toBeVisible();
  await expect(table.getByRole("cell", { name: "1250,5", exact: true })).toBeVisible();
  await expect(table.getByRole("cell", { name: "9 may 2031", exact: true })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Fase" })).toHaveCount(0);
  await page.getByRole("button", { name: "Columnas de campos (3)" }).click();
  await expect(page.getByRole("checkbox", { name: "Fase" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "Coste" }).uncheck();
  await page.getByRole("checkbox", { name: "Fase" }).check();
  await expect(table.getByRole("columnheader", { name: "Fase" })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Coste" })).toHaveCount(0);
  await expect(page).toHaveURL(/campos=/);
  await page.reload();
  await expect(table.getByRole("columnheader", { name: "Fase" })).toBeVisible();
  await expect(table.getByRole("cell", { name: XSS, exact: true })).toHaveCount(2);
  await noImages(page);
  await clean(page);
  // Sin sitio para columnas, bajo el título.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(table.getByRole("columnheader", { name: "Fase" })).toBeHidden();
  await expect(table.getByText("9 may 2031").filter({ visible: true })).toBeVisible();
  await clean(page);

  // En otro proyecto se conservan, tras un botón y solo para leer.
  await mutate(page, "tasks.transfer", { taskId, boardId: obra.boardId });
  await page.goto(`/t/${key}`);
  const show = fields.getByRole("button", { name: "Ver campos de otros proyectos (5)" });
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await expect(fields.getByText("9 may 2031")).toBeHidden();
  await show.click();
  await expect(fields.getByRole("heading", { name: "Casa" })).toBeVisible();
  await expect(fields.getByText("9 may 2031")).toBeVisible();
  await expect(fields.getByText("Sí", { exact: true })).toBeVisible();
  await expect(fields.getByRole("textbox")).toHaveCount(0);
  await noImages(page);
  // La página entera a la vista: un botón cortado por la barra inferior se mediría más pequeño.
  await page.setViewportSize({ width: 390, height: 3000 });
  await clean(page);
});
