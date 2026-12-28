// F3-T12, búsqueda (FLUJO §20): la paleta con Ctrl+K y `/buscar` en el móvil. search.no-leak-property
// con un guest: ni lo que no se le compartió ni cuánto hay. a11y.axe-pages de las dos.
import type { Page } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { expect, test } from "./support/test";
import { overflow, smallTargets } from "./support/touch";
import { textOutsideCatalog } from "./support/visible-text";

const GUEST = "anselma@foco.test";

async function check(page: Page, where: string) {
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await violations(page), `${where} (${colorScheme})`).toEqual([]);
  }
  expect(await textOutsideCatalog(page), where).toEqual([]);
}
const palette = (page: Page) => page.getByRole("dialog", { name: "Buscar" });
const field = (page: Page) =>
  page.getByRole("combobox", { name: "Buscar tareas, comentarios y acciones" });
const options = (page: Page) =>
  page.getByRole("listbox", { name: "Encontrado" }).getByRole("option");
const group = (page: Page, name: string) => page.getByRole("group", { name });

test("la paleta busca, lleva a una clave y ejecuta acciones, todo con el teclado", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { url, task, slug } = await setUpBoard(page, "casimira@foco.test", "CSM");
  await mutate(page, "comments.create", {
    taskId: task.taskId,
    bodyMd: "El andamio llega el **martes**",
  });
  await page.goto(url);
  const opener = page.getByRole("button", { name: "Buscar", exact: true });
  await expect(opener).toHaveAttribute("aria-keyshortcuts", "Control+K");
  // El botón está desde antes de que la página atienda el teclado.
  await expect(page.locator('main [draggable="true"]').first()).toBeAttached();

  await test.step("se abre y se cierra, y el foco vuelve a su sitio", async () => {
    await opener.focus();
    await page.keyboard.press("Control+k");
    await expect(field(page)).toBeFocused();
    await expect(options(page)).toHaveText([
      "Ir a Mis tareas",
      "Iniciar foco",
      "Ir a Foco",
      "Ir a Notificaciones",
      "Ir a Papelera",
    ]);
    await check(page, "paleta");
    await page.keyboard.press("Control+k");
    await expect(palette(page)).toHaveCount(0);
    await expect(opener).toBeFocused();
    await opener.press("Enter");
    await expect(field(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  await test.step("tareas, comentarios y acciones", async () => {
    await page.keyboard.press("Control+k");
    await field(page).fill("andamio");
    await expect(group(page, "Comentarios").getByRole("option")).toContainText([
      /El andamio llega.*casimira en CSM-1/,
    ]);
    await expect(palette(page).getByRole("status")).toHaveText("Resultados: 1");
    await check(page, "paleta con un comentario");
    await field(page).fill("teléfono");
    await expect(group(page, "Tareas").getByRole("option")).toContainText([/CSM-1/]);
    await check(page, "paleta con una tarea");
    // Mientras llega lo nuevo, lo de antes se ve pero no se abre.
    const next = Promise.withResolvers<void>();
    await page.route("**/api/trpc/*search.find*", async (route) => {
      await next.promise;
      await route.continue();
    });
    await field(page).fill("andamio");
    await group(page, "Tareas").getByRole("option").click();
    await expect(palette(page).getByRole("status")).toHaveText("Buscando…");
    next.resolve();
    await expect(group(page, "Comentarios").getByRole("option")).toHaveCount(1);
    await expect(palette(page)).toBeVisible();
    await page.unrouteAll({ behavior: "wait" });
    // Intro en un botón es del botón, no de lo elegido en la lista.
    await palette(page).getByRole("button", { name: "Cerrar" }).press("Enter");
    await expect(palette(page)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(url);
    await page.keyboard.press("Control+k");
    // La de la papelera no está.
    await field(page).fill("descartada");
    await expect(palette(page).getByRole("status")).toHaveText(
      "Ninguna tarea ni comentario coincide.",
    );
    await expect(options(page)).toHaveCount(0);
    await check(page, "paleta sin resultados");
    await field(page).fill("mis tar");
    await expect(options(page)).toHaveText(["Ir a Mis tareas"]);
    await page.keyboard.press("Enter");
    await page.waitForURL("**/me?w=*");
    await expect(palette(page)).toHaveCount(0);
  });

  await test.step("una clave y la tecla Intro llevan a su tarea sin esperar a verla", async () => {
    const answer = Promise.withResolvers<void>();
    await page.route("**/api/trpc/*search.find*", async (route) => {
      await answer.promise;
      await route.continue();
    });
    await page.keyboard.press("Control+k");
    await field(page).fill("ir");
    await field(page).fill(` ${task.key.toLowerCase()} `);
    await page.keyboard.press("Enter");
    await expect(palette(page).getByRole("status")).toHaveText("Buscando…");
    expect(new URL(page.url()).pathname).toBe("/me");
    answer.resolve();
    await page.waitForURL(`**/t/${task.key}`);
    await expect(palette(page)).toHaveCount(0);
    await page.unrouteAll({ behavior: "wait" });
  });

  await test.step("con algo sin guardar pregunta antes de irse", async () => {
    await page.getByRole("button", { name: "Editar el título" }).click();
    await page.getByRole("textbox", { name: "Título" }).fill("A medias");
    await page.keyboard.press("Control+k");
    await field(page).fill("notif");
    await expect(options(page)).toHaveText(["Ir a Notificaciones"]);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Seguir editando" })).toBeFocused();
    expect(new URL(page.url()).pathname).toBe(`/t/${task.key}`);
    await page.getByRole("button", { name: "Descartar y salir" }).click();
    await page.waitForURL("**/notificaciones");
  });

  await test.step("el atajo vale desde que se ve la página nueva", async () => {
    // En el mismo instante en que aparece, antes de que corra ningún efecto posterior a pintar: desde
    // fuera, el navegador siempre llega después.
    await page.evaluate(() => {
      const seen = new MutationObserver(() => {
        if (document.querySelector("h1")?.textContent !== "Mis tareas") return;
        seen.disconnect();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
      });
      seen.observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await page
      .getByRole("navigation", { name: "Navegación principal" })
      .getByRole("link", { name: "Mis tareas" })
      .click();
    await expect(field(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
  });

  await test.step("iniciar foco", async () => {
    await page.keyboard.press("Control+k");
    await field(page).fill("iniciar");
    await page.keyboard.press("Enter");
    await page.waitForURL("**/foco");
    // La dirección cambia antes que la página: el atajo abriría la paleta de la que se va.
    await expect(page.getByRole("heading", { level: 1, name: "Foco" })).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(options(page).first()).toBeVisible();
    await expect(options(page).filter({ hasText: "Iniciar foco" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await mutate(page, "focus.discard", {});
  });

  await test.step("un fallo se dice y se puede repetir", async () => {
    await page.route("**/api/trpc/*search.find*", (route) => route.abort());
    await page.keyboard.press("Control+k");
    await field(page).fill("cemento");
    await expect(palette(page).getByRole("alert")).toHaveText("No se ha podido buscar.");
    await check(page, "paleta con un fallo");
    await page.unrouteAll({ behavior: "wait" });
    await palette(page).getByRole("button", { name: "Reintentar" }).press("Enter");
    await expect(palette(page).getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Escape");
  });

  await test.step("en el móvil, /buscar desde la navegación", async () => {
    await page.setViewportSize({ width: 375, height: 740 });
    await page.goto(url);
    const nav = page.getByRole("navigation", { name: "Secciones" });
    await expect(nav.getByRole("link")).toHaveText(["Tablero", "Lista", "Foco", "Buscar", "Yo"]);
    await nav.getByRole("link", { name: "Buscar" }).click();
    await page.waitForURL(`**/buscar?w=${slug}`);
    await expect(nav.getByRole("link", { name: "Buscar" })).toHaveAttribute("aria-current", "page");
    await expect(field(page)).toBeFocused();
    await field(page).fill("andamio");
    await expect(group(page, "Comentarios").getByRole("option")).toHaveCount(1);
    await check(page, "/buscar");
    expect(await smallTargets(page)).toEqual([]);
    expect(await overflow(page)).toBe(0);
    await options(page).first().click();
    await page.waitForURL(`**/t/${task.key}`);
  });
});

test("search.no-leak-property: un guest solo encuentra lo que se le compartió", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { workspaceId, slug, task, add } = await setUpBoard(page, "remedios@foco.test", "REM");
  await mutate(page, "tasks.update", {
    taskId: task.taskId,
    changes: { title: "Presupuesto del tejado" },
  });
  const secret = await add("Presupuesto secreto");
  for (const [taskId, bodyMd] of [
    [task.taskId, "El presupuesto está listo"],
    [secret.taskId, "Este presupuesto no se enseña"],
  ]) {
    await mutate(page, "comments.create", { taskId, bodyMd });
  }
  await mutate(page, "invitations.create", {
    workspaceId,
    email: GUEST,
    role: "guest",
    grant: { resourceType: "task", resourceId: task.taskId, level: "view" },
  });
  const guest = await (await browser.newContext()).newPage();
  await guest.goto(await linkFromMailbox(guest, GUEST, "/invitacion/"));
  await signUp(guest, GUEST);
  await guest.goto(await linkFromMailbox(guest, GUEST, "/verificar?token="));
  await guest.getByRole("button", { name: "Confirmar mi email" }).click();
  await guest.waitForURL("**/invitacion/*");
  await guest.getByRole("button", { name: "Aceptar", exact: false }).click();
  await guest.waitForURL(`**/t/${task.key}`);

  // Quien lo creó encuentra las dos.
  await page.goto(`/buscar?w=${slug}`);
  await field(page).fill("presupuesto");
  await expect(group(page, "Tareas").getByRole("option")).toHaveCount(2);
  await expect(group(page, "Comentarios").getByRole("option")).toHaveCount(2);

  // La invitada, solo la suya, y la cuenta no dice que haya más.
  await guest.goto("/buscar");
  await field(guest).fill("presupuesto");
  await expect(guest.getByRole("main").getByRole("status")).toHaveText("Resultados: 2");
  await expect(group(guest, "Tareas").getByRole("option")).toContainText([
    "Presupuesto del tejado",
  ]);
  await expect(group(guest, "Comentarios").getByRole("option")).toContainText([
    "El presupuesto está listo",
  ]);
  await expect(guest.getByText(/secreto|no se enseña/)).toHaveCount(0);
  // Una clave que no puede ver es como una que no existe.
  for (const key of [secret.key, "REM-999"]) {
    await field(guest).fill(key);
    await expect(guest.getByRole("main").getByRole("status")).toHaveText(
      "Ninguna tarea ni comentario coincide.",
    );
    await expect(options(guest)).toHaveCount(0);
  }
  // Sin «Mis tareas», que no tiene.
  await field(guest).fill("");
  await expect(options(guest)).toHaveText([
    "Ir a Compartido",
    "Iniciar foco",
    "Ir a Foco",
    "Ir a Notificaciones",
    "Ir a Papelera",
  ]);
  await check(guest, "/buscar de una invitada");

  // Al quitarle el acceso, lo que ya tenía a la vista se va sin volver a escribir.
  await field(guest).fill("presupuesto");
  await expect(guest.getByRole("main").getByRole("status")).toHaveText("Resultados: 2");
  const { people } = await query<{ people: { userId: string }[] }>(page, "grants.list", {
    resourceType: "task",
    resourceId: task.taskId,
  });
  await mutate(page, "grants.revoke", {
    resourceType: "task",
    resourceId: task.taskId,
    userId: people[0]!.userId,
  });
  await expect(guest.getByRole("main").getByRole("status")).toHaveText(
    "Ninguna tarea ni comentario coincide.",
  );
});
