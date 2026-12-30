// F2-T14l: el primer proyecto desde Mis tareas, mover un tablero de carpeta, renombrar y borrar un tag, y
// a11y.focus-returns: al cerrar cada formulario o confirmación, el foco vuelve a su botón y, si su
// fila ya no está, al título de su lista. Todo con el teclado.
import type { Page } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { openBoard, setUpBoard } from "./support/board";
import { expect, test } from "./support/test";
import { textOutsideCatalog } from "./support/visible-text";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Navegación principal" });

test("sin proyectos, Mis tareas ofrece crear el primero", async ({ page }) => {
  await signUp(page, "garbi@foco.test");
  await page.goto(await linkFromMailbox(page, "garbi@foco.test", "/verificar?token="));
  await page.getByRole("button", { name: "Confirmar mi email" }).click();
  await page.waitForURL("**/w/nuevo");
  await mutate(page, "workspaces.create", { name: "Casa Garbi", key: "GAR" });
  // En un teléfono, donde la barra lateral está plegada.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/me");
  await expect(page.getByRole("heading", { name: "Crea tu primer proyecto" })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await textOutsideCatalog(page)).toEqual([]);
  const name = page.getByLabel("Nombre del proyecto");
  await name.fill("  ");
  await name.press("Enter");
  await expect(
    page.getByText("Escribe un nombre de 1 a 80 caracteres, en una línea."),
  ).toBeVisible();
  await expect(name).toBeFocused();
  // La respuesta tarda más que el aviso en tiempo real, que ya quita el formulario: se va igual a él.
  const release = Promise.withResolvers<void>();
  await page.route("**/api/trpc/projects.create**", async (route) => {
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({ response });
  });
  await name.fill("Mudanza");
  await name.press("Enter");
  await expect(page.getByRole("heading", { name: "Crea tu primer proyecto" })).toHaveCount(0);
  // Pulsar el enlace de la página en la que ya está no es irse, aunque lleve el workspace y ella no.
  await page.getByRole("link", { name: "Yo", exact: true }).click();
  release.resolve();
  await page.waitForURL("**/w/casa-garbi/p/mudanza");
  await page.unroute("**/api/trpc/projects.create**");
  await page.goto("/me");
  await expect(page.getByText("No tienes tareas asignadas.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Crea tu primer proyecto" })).toHaveCount(0);

  // En otro workspace, pide ir a Foco antes de que llegue la respuesta: acaba allí, aunque Foco tarde.
  await mutate(page, "workspaces.create", { name: "Taller Garbi", key: "GAT" });
  await page.goto("/me?w=taller-garbi");
  const late = Promise.withResolvers<void>();
  await page.route("**/api/trpc/projects.create**", async (route) => {
    const response = await route.fetch();
    await late.promise;
    await route.fulfill({ response });
  });
  await name.fill("Banco");
  await name.press("Enter");
  const opening = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  await page.route(
    ({ pathname }) => pathname === "/foco",
    async (route) => {
      // Las precargas de los enlaces que se ven también la piden.
      if (!Object.keys(route.request().headers()).some((name) => /prefetch/.test(name))) {
        asked.resolve();
        await opening.promise;
      }
      await route.continue();
    },
  );
  await page.getByRole("link", { name: "Foco", exact: true }).click();
  await asked.promise;
  const taken = page.waitForURL("**/p/banco", { timeout: 3_000 }).then(
    () => true,
    () => false,
  );
  late.resolve();
  expect(await taken).toBe(false);
  opening.resolve();
  await page.waitForURL("**/foco");
});

test("a11y.focus-returns: el foco no se pierde al mover, renombrar, cancelar ni borrar", async ({
  page,
  context,
}) => {
  const { url, slug, project, workspaceId, task, add } = await setUpBoard(
    page,
    "olalla@foco.test",
    "OLA",
  );
  await mutate(page, "folders.create", { projectId: project.projectId, name: "Planta baja" });
  await mutate(page, "boards.create", { projectId: project.projectId, name: "Vacío" });
  await page.goto(`/w/${slug}/p/${project.slug}`);
  const nav = sidebar(page);
  const placeOf = async (name: string) => {
    const { projects } = await query<{
      projects: { folders: { name: string; boards: { name: string }[] }[] }[];
    }>(page, "workspaces.structure", { slug });
    return (
      projects[0]!.folders.find((folder) => folder.boards.some((one) => one.name === name))?.name ??
      null
    );
  };
  const actions = (name: string) => nav.getByRole("button", { name: `Acciones de ${name}` });
  const choose = async (name: string, action: string) => {
    await actions(name).press("Enter");
    await nav.getByRole("button", { name: action, exact: true }).press("Enter");
  };

  // Mover dentro de una carpeta y fuera de ella: la fila cambia de sitio y su botón sigue teniendo el
  // foco. La dirección no cambia.
  await choose("Obra", "Mover a carpeta");
  const folder = nav.getByLabel("Carpeta de Obra");
  await expect(folder).toBeFocused();
  await expect(folder).toHaveValue("");
  expect(await violations(page)).toEqual([]);
  expect(await textOutsideCatalog(page)).toEqual([]);
  await folder.selectOption({ label: "Planta baja" });
  await nav.getByRole("button", { name: "Mover", exact: true }).press("Enter");
  await expect.poll(() => placeOf("Obra")).toBe("Planta baja");
  const inside = nav.getByRole("listitem").filter({ hasText: "Planta baja" }).last();
  await expect(inside.getByRole("link", { name: "Obra" })).toBeVisible();
  await expect(actions("Obra")).toBeFocused();
  expect((await page.request.get(url)).status()).toBe(200);
  await choose("Obra", "Mover a carpeta");
  await folder.selectOption({ label: "Sin carpeta" });
  await nav.getByRole("button", { name: "Mover", exact: true }).press("Enter");
  await expect.poll(() => placeOf("Obra")).toBeNull();
  await expect(actions("Obra")).toBeFocused();

  // Cancelar un formulario o una confirmación.
  await choose("Obra", "Renombrar");
  await expect(nav.getByLabel("Nuevo nombre")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions("Obra")).toBeFocused();
  await choose("Vacío", "Borrar");
  const cancel = nav.getByRole("button", { name: "Cancelar" });
  await expect(cancel).toBeFocused();
  await expect(cancel).toHaveAccessibleDescription(/Se borra el tablero Vacío/);
  await cancel.press("Enter");
  await expect(actions("Vacío")).toBeFocused();
  // Borrado, su fila ya no está: el foco pasa al título de la lista.
  await choose("Vacío", "Borrar");
  await nav.getByRole("button", { name: "Borrar", exact: true }).press("Enter");
  await expect(actions("Vacío")).toHaveCount(0);
  await expect(nav.getByRole("heading", { name: "Proyectos" })).toBeFocused();
  await nav.getByRole("button", { name: "Nuevo proyecto" }).press("Enter");
  await expect(nav.getByLabel("Nombre del proyecto")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(nav.getByRole("button", { name: "Nuevo proyecto" })).toBeFocused();

  // Cancelar mientras se guarda y abrir otro: al llegar la respuesta, el segundo sigue como estaba.
  const release = Promise.withResolvers<void>();
  await page.route("**/api/trpc/boards.move**", async (route) => {
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({ response });
  });
  await choose("Obra", "Mover a carpeta");
  await folder.selectOption({ label: "Planta baja" });
  await nav.getByRole("button", { name: "Mover", exact: true }).press("Enter");
  await expect.poll(() => placeOf("Obra")).toBe("Planta baja");
  await nav.getByRole("button", { name: "Cancelar" }).press("Enter");
  await nav.getByRole("button", { name: "Nuevo proyecto" }).press("Enter");
  await nav.getByLabel("Nombre del proyecto").fill("A medias");
  const answered = page.waitForResponse("**/api/trpc/boards.move**");
  release.resolve();
  await answered;
  // La web ya la trató: el botón de cualquier formulario espera a que termine lo que está en marcha.
  await expect(nav.getByRole("button", { name: "Crear", exact: true })).toBeEnabled();
  await expect(inside.getByRole("link", { name: "Obra" })).toBeVisible();
  await expect(nav.getByLabel("Nombre del proyecto")).toHaveValue("A medias");
  await page.keyboard.press("Escape");
  await page.unroute("**/api/trpc/boards.move**");

  // La lista se relee por el cambio de otra sesión mientras se guarda: esa lectura aún no trae el
  // movimiento, y el foco se sigue esperando hasta la que sí lo trae.
  const send = Promise.withResolvers<void>();
  await page.route("**/api/trpc/boards.move**", async (route) => {
    await send.promise;
    await route.continue();
  });
  await choose("Obra", "Mover a carpeta");
  await folder.selectOption({ label: "Sin carpeta" });
  await nav.getByRole("button", { name: "Mover", exact: true }).press("Enter");
  await mutate(page, "folders.create", { projectId: project.projectId, name: "Azotea" });
  await expect(actions("Azotea")).toBeVisible();
  const reread = Promise.withResolvers<void>();
  await page.route(/[?&]_rsc=/, async (route) => {
    await reread.promise;
    await route.continue();
  });
  send.resolve();
  // Guardado y sin releer: el foco vuelve al botón en el sitio de antes, del que luego se va.
  await expect(inside.getByRole("button", { name: "Acciones de Obra" })).toBeFocused();
  reread.resolve();
  await expect(inside.getByRole("link", { name: "Obra" })).toHaveCount(0);
  await expect(actions("Obra")).toBeFocused();
  await page.unrouteAll({ behavior: "wait" });

  // En el panel de un teléfono, Escape cierra solo lo último que se abrió.
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = page.getByRole("button", { name: "Mostrar proyectos" });
  await panel.press("Enter");
  await actions("Obra").press("Enter");
  await expect(nav.getByRole("button", { name: "Mover a carpeta" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(nav.getByRole("button", { name: "Mover a carpeta" })).toHaveCount(0);
  await expect(actions("Obra")).toBeFocused();
  await choose("Obra", "Mover a carpeta");
  await expect(folder).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions("Obra")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions("Obra")).toBeHidden();
  await expect(panel).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });

  // En el tablero, el menú de una columna sustituye al de otra: es el último que se abrió, aunque entre
  // medias se abriera el de una tarjeta.
  await openBoard(page, url);
  const menus = ["la columna Por hacer", task.key, "la columna Hecho"].map((of) =>
    page.getByRole("main").getByRole("button", { name: `Acciones de ${of}`, exact: true }),
  );
  for (const menu of menus) await menu.press("Enter");
  const open = async () =>
    Promise.all(
      menus.map((menu) => menu.getAttribute("aria-expanded").then((at) => at === "true")),
    );
  expect(await open()).toEqual([false, true, true]);
  await page.keyboard.press("Escape");
  expect(await open()).toEqual([false, true, false]);
  await expect(menus[2]!).toBeFocused();
  await page.keyboard.press("Escape");
  expect(await open()).toEqual([false, false, false]);
  await expect(menus[1]!).toBeFocused();

  // Personas: cancelar una invitación quita su fila.
  await mutate(page, "invitations.create", {
    workspaceId,
    email: "nadie@foco.test",
    role: "member",
  });
  await page.goto(`/w/${slug}/ajustes/personas`);
  // Mientras se reenvía, la lista se relee por una invitación enviada justo antes y se pulsa alguna
  // tecla: con su botón desactivado, el foco se sigue esperando.
  const listed = Promise.withResolvers<void>();
  await page.route(/[?&]_rsc=/, async (route) => {
    await listed.promise;
    await route.continue();
  });
  await page.getByLabel("Email", { exact: true }).fill("ninguno@foco.test");
  const invited = page.waitForResponse("**/api/trpc/invitations.create**");
  await page.getByRole("button", { name: "Enviar invitación" }).press("Enter");
  await invited;
  const mailed = Promise.withResolvers<void>();
  await page.route("**/api/trpc/invitations.resend**", async (route) => {
    await mailed.promise;
    await route.continue();
  });
  const invitation = page.getByRole("listitem").filter({ hasText: "nadie@foco.test" });
  const resend = invitation.getByRole("button", { name: "Reenviar", exact: true });
  await resend.press("Enter");
  await expect(resend).toBeDisabled();
  listed.resolve();
  await expect(page.getByRole("heading", { name: "Pendientes · 2" })).toBeVisible();
  await page.keyboard.press("Shift");
  await page.keyboard.press("x");
  mailed.resolve();
  await expect(resend).toBeEnabled();
  await expect(resend).toBeFocused();
  await page.unrouteAll({ behavior: "wait" });
  await invitation.getByRole("button", { name: "Cancelar invitación" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Pendientes · 1" })).toBeFocused();

  // Un tag se renombra donde se elige, y cambia en la tarea.
  await mutate(page, "tags.create", { workspaceId, name: "pronto" });
  await page.goto(`/t/${task.key}`);
  await page.getByRole("button", { name: "Cambiar tags" }).press("Enter");
  const rename = page.getByRole("button", { name: "Renombrar el tag urgente" });
  await rename.press("Enter");
  const name = page.getByLabel("Nombre del tag");
  await expect(name).toBeFocused();
  await name.fill("pronto");
  await name.press("Enter");
  // Ya hay otro con ese nombre: se dice, y lo escrito sigue ahí.
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveValue("pronto");
  await name.fill("para ya");
  await name.press("Enter");
  await expect(page.getByRole("button", { name: "Renombrar el tag para ya" })).toBeFocused();
  // Con muchos y un filtro, uno que deja de encajar se va de la lista: el foco pasa al filtro.
  for (let i = 0; i < 8; i++) await mutate(page, "tags.create", { workspaceId, name: `otro ${i}` });
  await page.reload();
  await page.getByRole("button", { name: "Cambiar tags" }).press("Enter");
  const filter = page.getByRole("region", { name: "Tags" }).getByLabel("Filtrar");
  await filter.fill("para");
  await page.getByRole("button", { name: "Renombrar el tag para ya" }).press("Enter");
  await name.fill("para nada");
  await name.press("Enter");
  await expect(page.getByRole("button", { name: "Renombrar el tag para nada" })).toBeFocused();
  await page.getByRole("button", { name: "Renombrar el tag para nada" }).press("Enter");
  await name.fill("hoy");
  await name.press("Enter");
  await expect(page.getByRole("button", { name: /^Renombrar el tag/ })).toHaveCount(0);
  await expect(filter).toBeFocused();
  // Lo mismo si la primera relectura falla: la fila sigue ahí con su nombre viejo, y se va más tarde.
  await filter.fill("hoy");
  const row = page.getByRole("button", { name: "Renombrar el tag hoy" });
  const reads = (url: URL) => /\/api\/trpc\/.*tasks\.(get|options)/.test(url.pathname);
  await page.route(reads, (route) => route.abort());
  await row.press("Enter");
  await name.fill("mañana");
  const failed = page.waitForEvent("requestfailed", (request) => reads(new URL(request.url())));
  await name.press("Enter");
  await failed;
  await expect(row).toBeFocused();
  await page.unroute(reads);
  await mutate(page, "tasks.update", { taskId: task.taskId, changes: { priority: "low" } });
  // Tras un fallo, la siguiente lectura espera unos segundos.
  await expect(row).toHaveCount(0, { timeout: 20_000 });
  await expect(filter).toBeFocused();
  await expect(
    page.getByRole("region", { name: "Tags" }).getByRole("listitem").filter({ hasText: "mañana" }),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await textOutsideCatalog(page)).toEqual([]);

  // tag.delete-removes-everywhere: pregunta en cuántas tareas está, y se va de todas en vivo.
  const { tagId } = await mutate<{ tagId: string }>(page, "tags.create", {
    workspaceId,
    name: "sobra",
  });
  const second = await add("Otra con el tag");
  for (const { taskId } of [task, second]) await mutate(page, "tasks.addTag", { taskId, tagId });
  const watching = await context.newPage();
  await watching.goto(`/t/${second.key}`);
  const theirs = watching.getByRole("region", { name: "Tags" }).getByText("sobra", { exact: true });
  await expect(theirs).toBeVisible();
  await filter.fill("sobra");
  const bin = page.getByRole("button", { name: "Borrar el tag sobra" });
  const keep = page.getByRole("button", { name: "No, mantener" });
  // Sin poder contarlas no se borra: se vuelve a contar.
  const yes = page.getByRole("button", { name: "Sí, borrar" });
  await context.setOffline(true);
  await bin.press("Enter");
  await expect(keep).toHaveAccessibleDescription(/^No se ha podido contar/);
  await expect(yes).toHaveCount(0);
  // Con el foco en el botón que se va, no se pierde al fallar.
  await context.setOffline(false);
  let fail!: () => void;
  const failing = new Promise<void>((resolve) => (fail = resolve));
  await page.route(/tags\.usage/, async (route) => {
    await failing;
    await route.abort();
  });
  await page.getByRole("button", { name: "Contar otra vez" }).press("Enter");
  await yes.focus();
  fail();
  await expect(yes).toHaveCount(0);
  await expect(keep).toBeFocused();
  await page.unroute(/tags\.usage/);
  let count!: () => void;
  const counted = new Promise<void>((resolve) => (count = resolve));
  await page.route(/tags\.usage/, async (route) => {
    await counted;
    await route.continue();
  });
  await page.getByRole("button", { name: "Contar otra vez" }).press("Enter");
  await expect(keep).toBeFocused();
  await expect(keep).toHaveAccessibleDescription(/Se están contando/);
  await expect(yes).toHaveAttribute("aria-disabled", "true");
  await yes.press("Enter");
  count();
  await expect(yes).toHaveAttribute("aria-disabled", "false");
  await expect(keep).toHaveAccessibleDescription(
    /^¿Borrar el tag sobra\? Se quita de las 2 tareas que lo llevan/,
  );
  expect(await violations(page)).toEqual([]);
  expect(await textOutsideCatalog(page)).toEqual([]);
  await keep.press("Enter");
  await expect(bin).toBeFocused();
  // Escape responde que no.
  await bin.press("Enter");
  await expect(keep).toBeFocused();
  await keep.press("Escape");
  await expect(keep).toHaveCount(0);
  await expect(bin).toBeFocused();
  // Mientras se renombra no está su botón: el foco va al filtro.
  await bin.press("Enter");
  await expect(keep).toBeFocused();
  await page.getByRole("button", { name: "Renombrar el tag sobra" }).press("Enter");
  await expect(bin).toHaveCount(0);
  await keep.press("Enter");
  await expect(filter).toBeFocused();
  await page.getByRole("button", { name: "Cancelar", exact: true }).press("Enter");
  // Le cambian el nombre con la pregunta abierta: ya no es lo que se preguntaba.
  await bin.press("Enter");
  await expect(keep).toBeFocused();
  await mutate(page, "tags.rename", { tagId, name: "sobrante" });
  await expect(keep).toHaveCount(0);
  await expect(page.getByText("Le han cambiado el nombre mientras tanto")).toBeVisible();
  await expect(filter).toBeFocused();
  // Cerrar la lista con la pregunta abierta la descarta.
  const picker = page.getByRole("button", { name: "Cambiar tags" });
  await page.getByRole("button", { name: "Borrar el tag sobrante" }).press("Enter");
  await expect(keep).toBeFocused();
  await picker.press("Enter");
  await picker.press("Enter");
  await expect(page.getByRole("button", { name: "Borrar el tag sobrante" })).toBeVisible();
  await expect(keep).toHaveCount(0);
  await expect(picker).toBeFocused();
  // Escribir en el filtro también: al volver su fila, no salta el foco.
  await page.getByRole("button", { name: "Borrar el tag sobrante" }).press("Enter");
  await expect(keep).toBeFocused();
  await filter.fill("otra cosa");
  await filter.fill("sobra");
  await expect(page.getByRole("button", { name: "Borrar el tag sobrante" })).toBeVisible();
  await expect(keep).toHaveCount(0);
  await expect(filter).toBeFocused();
  await page.getByRole("button", { name: "Borrar el tag sobrante" }).press("Enter");
  await expect(keep).toBeFocused();
  // Enviado ya no hay vuelta atrás: «No, mantener» no hace como si la hubiera.
  let remove!: () => void;
  const removed = new Promise<void>((resolve) => (remove = resolve));
  await page.route(/tags\.delete/, async (route) => {
    await removed;
    await route.continue();
  });
  await expect(yes).toHaveAttribute("aria-disabled", "false");
  await yes.press("Enter");
  await expect(keep).toHaveAttribute("aria-disabled", "true");
  await keep.press("Enter");
  await expect(keep).toBeFocused();
  remove();
  await expect(page.getByRole("button", { name: /^Borrar el tag/ })).toHaveCount(0);
  await expect(filter).toBeFocused();
  await expect(watching.getByRole("region", { name: "Tags" })).toContainText("Sin tags");
  await filter.fill("");
  await expect(page.getByRole("button", { name: "Borrar el tag pronto" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Tags" })).not.toContainText("sobra");

  // Con ocho ya no hay filtro, y lo que tenía escrito deja de esconder las demás.
  await filter.fill("pronto");
  const { options } = await query<{ options: { tags: { tagId: string; name: string }[] } }>(
    page,
    "tasks.get",
    { taskId: task.taskId },
  );
  const others = options.tags.filter(({ name }) => name !== "pronto");
  expect(options.tags.length).toBeGreaterThan(8);
  for (const { tagId: other, name } of others.slice(7)) {
    await mutate(page, "tags.delete", { tagId: other, name, tasks: 1 });
  }
  await expect(filter).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Borrar el tag/ })).toHaveCount(8);
});
