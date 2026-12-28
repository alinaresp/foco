// Automatizaciones (FLUJO §22): una regla escrita en el constructor se ejecuta al darse su disparador y
// sale en sus ejecuciones; se edita, se para y se borra. Solo para owner y admin. a11y.axe-pages de su página.
import type { Page } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { expect, test } from "./support/test";
import { overflow, smallTargets } from "./support/touch";
import { textOutsideCatalog } from "./support/visible-text";

const OWNER = "eulogia@foco.test";
const MEMBER = "teodomiro@foco.test";

async function clean(page: Page) {
  expect(await textOutsideCatalog(page)).toEqual([]);
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await violations(page), colorScheme).toEqual([]);
  }
}
async function phone(page: Page) {
  await page.setViewportSize({ width: 375, height: 740 });
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 720 });
}

test("una regla del constructor se ejecuta y sale en sus ejecuciones", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const { slug, workspaceId, boardId, task, add } = await setUpBoard(page, OWNER, "EUL");
  await mutate(page, "invitations.create", { workspaceId, email: MEMBER, role: "member" });

  await page.goto("/me");
  await page
    .getByRole("navigation", { name: "Navegación principal" })
    .getByRole("link", { name: "Automatizaciones" })
    .click();
  await page.waitForURL(`**/w/${slug}/automatizaciones`);
  await expect(page.getByText("Aún no hay automatizaciones")).toBeVisible();
  await clean(page);

  // «Cuando» llega a hechas, «Si» es de prioridad alta, «Hacer» comentar y añadir un tag.
  const create = page.getByRole("button", { name: "Nueva automatización" });
  await create.click();
  const form = page.getByRole("form", { name: "Nueva automatización" });
  await expect(form.getByRole("heading", { name: "Nueva automatización" })).toBeFocused();
  // Con un solo proyecto, ya está elegido. Sin nombre no se guarda, y se dice dónde falta.
  const activate = form.getByRole("button", { name: "Activar" });
  await expect(form.getByLabel("Disparador")).toBeVisible();
  await activate.click();
  await expect(form.getByLabel("Nombre")).toBeFocused();
  await form.getByLabel("Nombre").fill("Al terminar");
  await form.getByLabel("Disparador").selectOption({ label: "Una tarea cambia de columna" });
  await form.getByLabel("Llega a").selectOption({ label: "cualquier columna de «Hecho»" });
  await form.getByRole("button", { name: "Añadir condición" }).click();
  const condition = form.getByRole("group", { name: "Condición 1" });
  await expect(condition.getByLabel("Condición", { exact: true })).toBeFocused();
  await activate.click();
  await expect(condition.getByText("Falta algo por elegir")).toBeVisible();
  await expect(condition.getByLabel("Condición", { exact: true })).toBeFocused();
  await condition.getByLabel("Valor").selectOption({ label: "Alta" });
  const first = form.getByRole("group", { name: "Acción 1" });
  await first.getByLabel("Acción", { exact: true }).selectOption({ label: "Comentar" });
  await first.getByLabel("Comentario", { exact: true }).fill("Lista: ");
  await first.getByRole("button", { name: "Título" }).click();
  await expect(first.getByLabel("Comentario", { exact: true })).toHaveValue("Lista: {{tarea}}");
  await expect(first.getByLabel("Comentario", { exact: true })).toBeFocused();
  await form.getByRole("button", { name: "Añadir acción" }).click();
  const second = form.getByRole("group", { name: "Acción 2" });
  await second.getByLabel("Acción", { exact: true }).selectOption({ label: "Avisar" });
  await second.getByLabel("A quien la tenga asignada").check();
  await clean(page);
  await phone(page);
  // Salir con algo escrito pregunta antes.
  await form.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Seguir editando" }).click();
  await activate.click();

  const rules = page.getByRole("region", { name: "Reforma" });
  const rule = rules.getByRole("listitem").filter({ hasText: "Al terminar" }).first();
  await expect(rule).toContainText("Activa");
  await expect(rule).toContainText("Una tarea llega a cualquier columna de «Hecho»");
  await expect(rule).toContainText("Su prioridad es Alta");
  await expect(rule).toContainText("Lista: {{tarea}}");
  await expect(
    rule.getByRole("button", { name: "Editar la automatización Al terminar" }),
  ).toBeFocused();

  // Al darse el disparador se ejecuta, y se ve sin recargar; en una de otra prioridad, no.
  await rule.getByRole("button", { name: "Ejecuciones de Al terminar" }).click();
  await expect(rule.getByText("Aún no se ha ejecutado.")).toBeVisible();
  const { columns } = (await query<{ columns: { id: string; name: string }[] }>(
    page,
    "tasks.list",
    {
      boardId,
    },
  ))!;
  const done = columns.find(({ name }) => name === "Hecho")!.id;
  const other = await add("Sin prioridad");
  await mutate(page, "tasks.move", { taskId: other.taskId, columnId: done });
  await mutate(page, "tasks.move", { taskId: task.taskId, columnId: done });
  const runs = rule.getByRole("list", { name: "Ejecuciones de Al terminar" });
  await expect(runs.getByRole("listitem")).toHaveCount(1);
  await expect(runs).toContainText("Hecha");
  await expect(runs.getByRole("link")).toHaveAttribute("href", `/t/${task.key}`);
  // Con la tarea renombrada, también su título.
  await mutate(page, "tasks.update", { taskId: task.taskId, changes: { title: "Rejuntar" } });
  await expect(runs.getByRole("link")).toContainText("Rejuntar");
  await clean(page);
  await phone(page);
  const { threads } = await query<{ threads: { automated: boolean; bodyMd: string }[] }>(
    page,
    "comments.list",
    { taskId: task.taskId },
  );
  expect(threads).toHaveLength(1);
  expect(threads[0]!.automated).toBe(true);
  expect(threads[0]!.bodyMd).toContain("Lista: Un título largo");

  // Editarla, pararla y volver a activarla.
  await rule.getByRole("button", { name: "Editar la automatización Al terminar" }).click();
  const edit = page.getByRole("form", { name: "Editar automatización" });
  await expect(edit.getByLabel("Llega a")).toHaveValue("category:done");
  await expect(edit.getByLabel("Comentario", { exact: true })).toHaveValue("Lista: {{tarea}}");
  await edit.getByLabel("Nombre").fill("Al cerrar");
  await edit.getByRole("button", { name: "Quitar la condición 1" }).click();
  await expect(edit.getByRole("button", { name: "Añadir condición" })).toBeFocused();
  await edit.getByRole("button", { name: "Guardar cambios" }).click();
  const renamed = rules.getByRole("listitem").filter({ hasText: "Al cerrar" }).first();
  await expect(renamed).not.toContainText("Su prioridad es");
  await renamed.getByRole("button", { name: "Parar la automatización Al cerrar" }).click();
  await expect(renamed).toContainText("Parada");
  await renamed.getByRole("button", { name: "Activar la automatización Al cerrar" }).click();
  await expect(renamed).toContainText("Activa");

  // Para un member no existe, ni está en la navegación.
  const member = await (await browser.newContext()).newPage();
  await member.goto(await linkFromMailbox(member, MEMBER, "/invitacion/"));
  await signUp(member, MEMBER);
  await member.goto(await linkFromMailbox(member, MEMBER, "/verificar?token="));
  await member.getByRole("button", { name: "Confirmar mi email" }).click();
  await member.waitForURL("**/invitacion/*");
  await member.getByRole("button", { name: "Aceptar", exact: false }).click();
  await member.waitForURL((url) => !url.pathname.startsWith("/invitacion"));
  await member.goto("/me");
  await expect(member.getByRole("link", { name: "Actividad" }).first()).toBeVisible();
  await expect(member.getByRole("link", { name: "Automatizaciones" })).toHaveCount(0);
  expect((await member.goto(`/w/${slug}/automatizaciones`))?.status()).toBe(404);

  // Borrarla pide confirmación.
  const erase = renamed.getByRole("button", { name: "Borrar la automatización Al cerrar" });
  await erase.click();
  await expect(renamed.getByRole("button", { name: "No, dejarla" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(erase).toBeFocused();
  await erase.click();
  await renamed.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(page.getByText("Aún no hay automatizaciones")).toBeVisible();
  await expect(create).toBeFocused();

  // Por horario: sin elegir días no se guarda, y se lee cuándo le toca.
  await create.click();
  await form.getByLabel("Nombre").fill("Repaso");
  await form.getByLabel("Disparador").selectOption({ label: "A una hora fija" });
  await form.getByLabel("Cada cuánto").selectOption({ label: "Unos días de la semana" });
  await form.getByLabel("Hora", { exact: true }).fill("08:30");
  await first.getByLabel("Acción", { exact: true }).selectOption({ label: "Comentar" });
  await first.getByLabel("Comentario", { exact: true }).fill("Toca repasarla");
  await activate.click();
  await expect(form.getByText("Falta algo por elegir")).toBeVisible();
  await form.getByLabel("lunes").check();
  await form.getByLabel("viernes").check();
  await clean(page);
  await phone(page);
  await activate.click();
  const timed = rules.getByRole("listitem").filter({ hasText: "Repaso" }).first();
  await expect(timed).toContainText("Cada lunes y viernes, a las 08:30");
  await timed.getByRole("button", { name: "Editar la automatización Repaso" }).click();
  await expect(edit.getByLabel("viernes")).toBeChecked();
  await expect(edit.getByLabel("Hora", { exact: true })).toHaveValue("08:30");
});
