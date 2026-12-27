// F3-T04, comentarios (FLUJO §18): se comenta con una mención, se responde en hilo, aparece en vivo en la
// otra sesión y se edita y se borra. can.guest-people-list-limited y xss.markdown-fixtures, en pantalla.
import type { Page } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { expect, test } from "./support/test";
import { overflow, smallTargets } from "./support/touch";
import { textOutsideCatalog } from "./support/visible-text";

const GUEST = "gumersinda@foco.test";
const PAYLOAD = [
  "<script>window.__xss = 1</script>",
  '<img src=x onerror="window.__xss = 2">',
  "[malo](javascript:window.__xss=3)",
  "![pixel](https://evil.test/pixel.png)",
].join("\n\n");

async function check(page: Page, where: string) {
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
    expect(await violations(page), `${where} (${colorScheme})`).toEqual([]);
  }
  expect(await textOutsideCatalog(page), where).toEqual([]);
}
const section = (page: Page) => page.getByRole("region", { name: "Comentarios", exact: true });
const field = (page: Page) => section(page).getByLabel("Escribe un comentario");
const post = (page: Page) =>
  section(page).getByRole("button", { name: "Comentar", exact: true }).click();

test("comentar con una mención, responder en hilo y verlo en vivo", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { workspaceId, task } = await setUpBoard(page, "hermelinda@foco.test", "HER");
  const { taskId } = task;
  await mutate(page, "invitations.create", {
    workspaceId,
    email: GUEST,
    role: "guest",
    grant: { resourceType: "task", resourceId: taskId, level: "comment" },
  });
  const guest = await (await browser.newContext()).newPage();
  const evil: string[] = [];
  guest.on("request", (request) => {
    if (request.url().includes("evil.test")) evil.push(request.url());
  });
  await guest.goto(await linkFromMailbox(guest, GUEST, "/invitacion/"));
  await signUp(guest, GUEST);
  await guest.goto(await linkFromMailbox(guest, GUEST, "/verificar?token="));
  await guest.getByRole("button", { name: "Confirmar mi email" }).click();
  await guest.waitForURL("**/invitacion/*");
  await guest.getByRole("button", { name: "Aceptar", exact: false }).click();
  await guest.waitForURL(`**/t/${task.key}`);
  await expect(section(guest).getByText("Aún no hay comentarios.")).toBeVisible();

  // Las sugerencias son solo quien accede a la tarea; con el teclado se pone la mención.
  const people = await query<{ handle: string }[]>(guest, "tasks.people", { taskId });
  expect(people).toHaveLength(2);
  const { handle: owner } = people.find(({ handle }) => handle.includes("hermelinda"))!;
  await field(guest).pressSequentially("Hola @");
  const suggestions = section(guest).getByRole("list", { name: "Personas a las que mencionar" });
  await expect(suggestions.getByRole("button")).toHaveCount(2);
  await check(guest, "sugerencias de menciones");
  await field(guest).pressSequentially(owner.slice(0, 5));
  await expect(suggestions.getByRole("button")).toHaveCount(1);
  // Con el cursor en medio del handle se pone entero, sin dejar un resto.
  await field(guest).press("ArrowLeft");
  await field(guest).press("Enter");
  await expect(field(guest)).toHaveValue(`Hola @${owner} `);
  await expect(suggestions).toHaveCount(0);
  await field(guest).pressSequentially("y @nadie_aqui, ¿lo veis?");

  // Con la tarea ya abierta en la otra sesión.
  await page.goto(`/t/${task.key}`);
  await expect(section(page).getByText("Aún no hay comentarios.")).toBeVisible();
  await post(guest);
  await expect(field(guest)).toHaveValue("");
  await expect(field(guest)).toBeFocused();
  for (const one of [guest, page]) {
    await expect(section(one).locator(".mention")).toHaveText([`@${owner}`]);
    await expect(section(one).getByText("@nadie_aqui, ¿lo veis?")).toBeVisible();
    await expect(section(one).getByText("· 1", { exact: true })).toBeVisible();
  }

  // La dueña responde: la respuesta sale en el hilo, y aquí en vivo.
  await section(page)
    .getByRole("button", { name: /^Responder a/ })
    .click();
  const reply = section(page).getByLabel("Escribe una respuesta");
  await expect(reply).toBeFocused();
  await reply.fill(PAYLOAD);
  // Escape no tira lo escrito.
  await reply.press("Escape");
  await expect(reply).toHaveValue(PAYLOAD);
  await section(page).getByRole("button", { name: "Responder", exact: true }).click();
  await expect(section(page).getByRole("button", { name: /^Responder a/ })).toBeFocused();
  const replies = section(guest).getByRole("list", { name: /^Respuestas a/ });
  await expect(replies.getByText("malo", { exact: true })).toBeVisible();
  // xss.markdown-fixtures
  for (const one of [guest, page]) {
    expect(await one.evaluate(() => (window as { __xss?: unknown }).__xss)).toBeUndefined();
    await expect(
      section(one).locator("script, img[src*='evil'], a[href^='javascript']"),
    ).toHaveCount(0);
  }
  expect(evil).toEqual([]);

  // Lo propio se edita; lo ajeno, no: la dueña solo puede borrarlo.
  await expect(replies.getByRole("button")).toHaveCount(0);
  await section(guest).getByRole("button", { name: "Editar tu comentario" }).click();
  const edit = section(guest).getByLabel("Edita tu comentario");
  await edit.fill("Mejor así");
  await section(guest).getByRole("button", { name: "Guardar" }).click();
  await expect(section(guest).getByRole("button", { name: "Editar tu comentario" })).toBeFocused();
  await expect(section(page).getByText("Mejor así")).toBeVisible();
  await expect(section(page).getByText("Editado")).toBeVisible();
  await expect(section(page).getByRole("button", { name: "Editar tu comentario" })).toHaveCount(1);
  await check(page, "comentarios");
  await page.setViewportSize({ width: 375, height: 740 });
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);

  // Borrar el que tiene respuestas deja su hueco, en las dos.
  await section(page)
    .getByRole("button", { name: /^Borrar el comentario de/ })
    .first()
    .click();
  await expect(section(page).getByText("sus respuestas se quedan", { exact: false })).toBeVisible();
  await section(page).getByRole("button", { name: "Borrar", exact: true }).click();
  await expect(section(page)).toBeFocused();
  for (const one of [guest, page]) {
    await expect(section(one).getByText("Comentario borrado.")).toBeVisible();
    await expect(section(one).getByText("Mejor así")).toHaveCount(0);
    await expect(section(one).getByText("malo", { exact: true })).toBeVisible();
  }

  // Un borrador no se pierde al salir sin querer.
  await field(page).fill("A medias");
  await page.getByRole("link", { name: "Obra" }).click();
  await expect(page.getByText("Hay cambios sin guardar en la tarea.")).toBeVisible();
  await page.getByRole("button", { name: "Seguir editando" }).click();
  await expect(field(page)).toHaveValue("A medias");
});

test("los anteriores, por páginas; quien solo mira los lee sin formulario", async ({ page }) => {
  const { task } = await setUpBoard(page, "iluminada@foco.test", "ILU");
  const { taskId } = task;
  for (let n = 1; n <= 22; n++) {
    await mutate(page, "comments.create", { taskId, bodyMd: `Comentario n.º ${n}.` });
  }
  await page.goto(`/t/${task.key}`);
  await expect(section(page).getByText("· 22", { exact: true })).toBeVisible();
  await expect(section(page).getByText("Comentario n.º 2.")).toHaveCount(0);
  // El hilo más antiguo a la vista se queda mientras se escribe en él, aunque uno nuevo lo empuje fuera.
  const oldest = section(page).getByText("Comentario n.º 3.", { exact: true });
  await section(page)
    .getByRole("button", { name: /^Responder a/ })
    .first()
    .click();
  await section(page).getByLabel("Escribe una respuesta").fill("A medio escribir");
  await mutate(page, "comments.create", { taskId, bodyMd: "Comentario n.º 23." });
  await expect(section(page).getByText("Comentario n.º 23.")).toBeVisible();
  await expect(oldest).toBeVisible();
  await expect(section(page).getByLabel("Escribe una respuesta")).toHaveValue("A medio escribir");
  // Su página se carga sola: el hilo sigue en vivo.
  await expect(section(page).getByText("Comentario n.º 1.", { exact: true })).toBeVisible();
  await expect(section(page).getByRole("button", { name: "Ver anteriores" })).toHaveCount(0);
  await mutate(page, "comments.create", {
    taskId,
    bodyMd: "Otra respuesta",
    replyTo: (await query<{ threads: { commentId: string }[] }>(page, "comments.list", { taskId }))
      .threads[0]!.commentId,
  });
  await expect(section(page).getByText("Otra respuesta")).toBeVisible();
  await section(page).getByRole("button", { name: "Cancelar" }).click();
  // Si lo borran mientras se le responde, el comentario se va y lo escrito se queda.
  const last = section(page).getByText("Comentario n.º 23.");
  await section(page)
    .getByRole("button", { name: /^Responder a/ })
    .last()
    .click();
  await section(page).getByLabel("Escribe una respuesta").fill("Tarde");
  const { threads } = await query<{ threads: { commentId: string }[] }>(page, "comments.list", {
    taskId,
  });
  const [before, target] = threads.slice(-2);
  await mutate(page, "comments.delete", { taskId, commentId: target!.commentId });
  await expect(last).toHaveCount(0);
  await expect(section(page).getByLabel("Escribe una respuesta")).toHaveValue("Tarde");
  await section(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(section(page).getByText("Comentario borrado.")).toHaveCount(0);
  // Editado en otra sesión mientras se edita aquí: se avisa antes de pisarlo.
  await section(page).getByRole("button", { name: "Editar tu comentario" }).last().click();
  await section(page).getByLabel("Edita tu comentario").fill("Lo mío");
  await mutate(page, "comments.update", {
    taskId,
    commentId: before!.commentId,
    bodyMd: "Desde otra pestaña",
  });
  await expect(section(page).getByText("Editado")).toBeVisible();
  await section(page).getByRole("button", { name: "Guardar" }).click();
  await expect(
    section(page).getByText("ha cambiado en otra sesión", { exact: false }),
  ).toBeVisible();
  // Se enseña lo que se va a sustituir.
  await expect(section(page).getByText("Lo que hay guardado ahora:")).toBeVisible();
  await expect(section(page).getByText("Desde otra pestaña")).toBeVisible();
  await section(page).getByRole("button", { name: "Guardar" }).click();
  await expect(section(page).getByText("Lo mío")).toBeVisible();

  // Borrado en otra sesión mientras se edita aquí: lo escrito se queda para copiarlo.
  const mine = await mutate<{ commentId: string }>(page, "comments.create", {
    taskId,
    bodyMd: "Avisa a @ilu",
  });
  await expect(section(page).getByText("Avisa a @ilu")).toBeVisible();
  await section(page).getByRole("button", { name: "Editar tu comentario" }).last().click();
  const edit = section(page).getByLabel("Edita tu comentario");
  // Escape cierra primero las sugerencias, aunque no haya nada sin guardar.
  const suggestions = section(page).getByRole("list", { name: "Personas a las que mencionar" });
  await edit.press("End");
  await expect(suggestions).toBeVisible();
  await edit.press("Escape");
  await expect(suggestions).toHaveCount(0);
  await expect(edit).toBeVisible();
  // En código no se menciona a nadie: tampoco se sugiere.
  await edit.fill("");
  await edit.pressSequentially("`@ilu");
  await expect(suggestions).toBeVisible();
  await edit.pressSequentially("`");
  await edit.press("ArrowLeft");
  await expect(suggestions).toHaveCount(0);
  await mutate(page, "comments.delete", { taskId, commentId: mine.commentId });
  await expect(section(page).getByText("Comentario borrado.")).toBeVisible();
  await expect(edit).toHaveValue("`@ilu`");
  await section(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(section(page).getByText("Comentario borrado.")).toHaveCount(0);
  await mutate(page, "tasks.trash", { taskId });
  await expect(field(page)).toHaveCount(0);
  await expect(section(page).getByText("Lo mío")).toBeVisible();
  await expect(section(page).getByRole("button")).toHaveCount(0);
});
