// Gantt (FLUJO §24): barras de inicio a vencimiento, flechas de quién bloquea a quién y arrastre que mueve,
// estira o une. deps.cycle-detection-property al arrastrar: lo que cerraría un ciclo se rechaza.
// calendar.drag-without-permission en el gantt. trash.hidden-everywhere y a11y.axe-pages, también aquí.
import type { Page } from "@playwright/test";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { sql } from "./support/sql";
import { expect, test } from "./support/test";
import { overflow, smallTargets } from "./support/touch";
import { textOutsideCatalog } from "./support/visible-text";

test.use({ actionTimeout: 10_000 });

/** El que viene: las fechas nunca han pasado. */
const YEAR = new Date().getFullYear() + 1;
/** Lo que mide un día en el dibujo. */
const DAY = 32;
const gantt = (page: Page) => page.getByRole("region", { name: "Gantt del tablero" });
const bar = (page: Page, taskId: string) => page.locator(`[data-bar="${taskId}"]`);
const widthOf = async (page: Page, taskId: string) =>
  Number(await bar(page, taskId).locator("rect").first().getAttribute("width"));

/** Tira de una parte de la barra tantos días. */
async function pull(page: Page, taskId: string, grip: "move" | "start" | "due", days: number) {
  const part =
    grip === "move"
      ? bar(page, taskId).locator("rect").first()
      : bar(page, taskId).locator(`[data-grip=${grip}]`);
  const box = (await part.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + days * DAY, y, { steps: 6 });
  await page.mouse.up();
}
async function join(page: Page, from: string, to: string) {
  const dot = (await bar(page, from).locator("[data-grip=link]").boundingBox())!;
  const end = (await bar(page, to).locator("rect").first().boundingBox())!;
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
  await page.mouse.up();
}
const datesOf = async (page: Page, taskId: string) => {
  const { startDate, dueDate } = await query<{ startDate: string | null; dueDate: string | null }>(
    page,
    "tasks.get",
    { taskId },
  );
  return [startDate, dueDate];
};
const toast = (page: Page, text: string) => page.locator("output li").filter({ hasText: text });

test("ver el plan, mover, estirar y unir barras", async ({ page }) => {
  test.setTimeout(120_000);
  const { add, url } = await setUpBoard(page, "anacleta@foco.test", "GAN");
  const walls = await add("Muros", { startDate: `${YEAR}-03-08`, dueDate: `${YEAR}-03-12` });
  const roof = await add("Tejado", { startDate: `${YEAR}-03-15`, dueDate: `${YEAR}-03-17` });
  const paint = await add("Pintura", { dueDate: `${YEAR}-03-22` });
  await add("Sin fechas");
  const gone = await add("Tirada", { dueDate: `${YEAR}-03-10` });
  await mutate(page, "tasks.trash", { taskId: gone.taskId });

  await test.step("la tarea que empieza antes, primero, y se abre donde hay barras", async () => {
    await page.goto(url);
    await page.getByRole("link", { name: "Gantt" }).click();
    await page.waitForURL("**?vista=gantt");
    await expect(bar(page, walls.taskId)).toBeInViewport();
    await expect(gantt(page).getByText(`marzo de ${YEAR}`)).toBeInViewport({ ratio: 1 });
    const names = gantt(page).getByRole("list", { name: "Tareas" }).getByRole("link");
    await expect(names).toHaveText([/Muros.*8 mar.*12 mar/, /Tejado/, /Pintura.*Vence.*22 mar/]);
    expect(await widthOf(page, walls.taskId)).toBe(5 * DAY - 4);
    expect(await widthOf(page, paint.taskId)).toBe(DAY - 4);
  });

  await test.step("mover cambia las dos fechas; estirar, una", async () => {
    await pull(page, walls.taskId, "move", -1);
    await expect
      .poll(() => datesOf(page, walls.taskId))
      .toEqual([`${YEAR}-03-07`, `${YEAR}-03-11`]);
    await expect(page.locator("output").filter({ has: page.locator("ul") })).toContainText(
      `${walls.key} va ahora del 7 mar al 11 mar`,
    );
    await pull(page, walls.taskId, "due", 2);
    await expect
      .poll(() => datesOf(page, walls.taskId))
      .toEqual([`${YEAR}-03-07`, `${YEAR}-03-13`]);
    await expect.poll(() => widthOf(page, walls.taskId)).toBe(7 * DAY - 4);
    // Le pone inicio a la que no lo tenía.
    await pull(page, paint.taskId, "start", -2);
    await expect
      .poll(() => datesOf(page, paint.taskId))
      .toEqual([`${YEAR}-03-20`, `${YEAR}-03-22`]);
  });

  await test.step("si no se guarda vuelve a su sitio, y Escape lo deja como estaba", async () => {
    await page.route("**/api/trpc/tasks.update*", (route) =>
      route.fulfill({ status: 500, body: "fallo" }),
    );
    const before = (await bar(page, roof.taskId).boundingBox())!.x;
    await pull(page, roof.taskId, "move", 2);
    await expect(toast(page, "ha vuelto a su día")).toBeVisible();
    await expect.poll(async () => (await bar(page, roof.taskId).boundingBox())!.x).toBe(before);
    await page.unroute("**/api/trpc/tasks.update*");
    const box = (await bar(page, roof.taskId).locator("rect").first().boundingBox())!;
    await page.mouse.move(box.x + 40, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + 40 + 3 * DAY, box.y + 5, { steps: 4 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect.poll(async () => (await bar(page, roof.taskId).boundingBox())!.x).toBe(before);
    expect(await datesOf(page, roof.taskId)).toEqual([`${YEAR}-03-15`, `${YEAR}-03-17`]);
  });

  await test.step("unir dos barras pone la flecha; cerrar un ciclo se rechaza", async () => {
    const arrow = (from: string, to: string) => page.locator(`[data-link="${from} ${to}"]`);
    await join(page, walls.taskId, roof.taskId);
    await expect(arrow(walls.taskId, roof.taskId)).toHaveCount(1);
    await join(page, roof.taskId, paint.taskId);
    await expect(arrow(roof.taskId, paint.taskId)).toHaveCount(1);
    await join(page, paint.taskId, walls.taskId);
    await expect(toast(page, "las tareas se bloquearían entre sí")).toBeVisible();
    await expect(arrow(paint.taskId, walls.taskId)).toHaveCount(0);
    await page.reload();
    await expect(page.locator("[data-link]")).toHaveCount(2);
    await expect(gantt(page).getByText(`Bloqueada por ${walls.key}`)).toHaveCount(1);
  });

  await test.step("si falla el primero de dos arrastres seguidos, solo se deshace ese", async () => {
    const gate = () => {
      let open!: () => void;
      return { opened: new Promise<void>((resolve) => (open = resolve)), open };
    };
    const [failing, saving] = [gate(), gate()];
    let first = true;
    await page.route("**/api/trpc/tasks.update*", async (route) => {
      if (!first) {
        await saving.opened;
        return route.continue();
      }
      first = false;
      await failing.opened;
      await route.fulfill({ status: 500, body: "fallo" });
    });
    await pull(page, roof.taskId, "move", 1);
    await pull(page, roof.taskId, "start", -2);
    expect(await widthOf(page, roof.taskId)).toBe(5 * DAY - 4);
    failing.open();
    // Con el segundo aún sin guardar: lo del primero ya no se ve.
    await expect.poll(() => widthOf(page, roof.taskId)).toBe(4 * DAY - 4);
    saving.open();
    await expect.poll(() => datesOf(page, roof.taskId)).toEqual([`${YEAR}-03-14`, `${YEAR}-03-17`]);
    await expect.poll(() => widthOf(page, roof.taskId)).toBe(4 * DAY - 4);
    await page.unroute("**/api/trpc/tasks.update*");
  });

  await test.step("dos arrastres seguidos ya guardados no vuelven un instante a lo de antes", async () => {
    // Lo que se lee tras guardar el primero no llega hasta que la lectura del segundo lo ha sustituido.
    let replaced!: () => void;
    const replacement = new Promise<void>((resolve) => (replaced = resolve));
    let [saved, waiting, reading] = [0, 0, 0];
    await page.route("**/api/trpc/tasks.update*", async (route) => {
      const response = await route.fetch();
      saved += 1;
      await route.fulfill({ response });
    });
    await page.route("**/api/trpc/*tasks.list*", async (route) => {
      reading += 1;
      if (saved < 2) {
        // La respuesta ya es la de antes del segundo: solo se retrasa su entrega.
        const response = await route.fetch();
        waiting += 1;
        await replacement;
        // La sustituida puede estar cancelada.
        await route.fulfill({ response }).catch(() => undefined);
        reading -= 1;
        return;
      }
      replaced();
      const response = await route.fetch();
      // Un nombre que solo trae esta respuesta: al verlo, ya se ha pintado.
      const body = (await response.text()).replaceAll('"Pintura"', '"Pintura leída"');
      await new Promise((resolve) => setTimeout(resolve, 700));
      // La sustituida puede estar cancelada.
      await route.fulfill({ response, body }).catch(() => undefined);
      reading -= 1;
    });
    await pull(page, roof.taskId, "due", 1);
    await expect.poll(() => [saved, waiting > 0]).toEqual([1, true]);
    await page.evaluate(
      ([taskId, still, day]) => {
        // Dónde empieza, en días desde otra que no se mueve, y cuántos dura.
        const seen = new Set<string>();
        const number = (id: string, name: string) =>
          Number(document.querySelector(`[data-bar="${id}"] rect`)?.getAttribute(name));
        const look = () => {
          const from = Math.round((number(taskId, "x") - number(still, "x")) / day);
          seen.add(`${from}:${Math.round(number(taskId, "width") / day)}`);
          requestAnimationFrame(look);
        };
        look();
        Object.assign(window, { seenBars: seen });
      },
      [roof.taskId, walls.taskId, DAY] as const,
    );
    const from = await page.evaluate(() => [
      ...(window as unknown as { seenBars: Set<string> }).seenBars,
    ]);
    expect(from).toHaveLength(1);
    const start = Number(from[0]!.split(":")[0]);
    await pull(page, roof.taskId, "start", 1);
    await expect.poll(() => datesOf(page, roof.taskId)).toEqual([`${YEAR}-03-15`, `${YEAR}-03-18`]);
    await replacement;
    // Hasta que se pinta la que sustituye a las demás, y dos fotogramas por si algo volviera después.
    await expect(gantt(page).getByRole("link", { name: /Pintura leída/ })).toBeVisible();
    await expect.poll(() => reading).toBe(0);
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    const seen = await page.evaluate(() => [
      ...(window as unknown as { seenBars: Set<string> }).seenBars,
    ]);
    // Con el primero, cinco días; con el segundo, cuatro desde el siguiente. Ni un instante lo de antes.
    expect(seen).toEqual([`${start}:5`, `${start + 1}:4`]);
    await page.unroute("**/api/trpc/*tasks.list*");
    await page.unroute("**/api/trpc/tasks.update*");
    await mutate(page, "tasks.update", {
      taskId: roof.taskId,
      changes: { startDate: `${YEAR}-03-14`, dueDate: `${YEAR}-03-17` },
    });
    await page.reload();
    await expect(page.locator("[data-link]")).toHaveCount(2);
  });

  await test.step("soltar el punto sobre la columna de tareas no une con lo que tapa", async () => {
    const before = await page.locator("[data-link]").count();
    const dot = (await bar(page, paint.taskId).locator("[data-grip=link]").boundingBox())!;
    const name = gantt(page).getByRole("link", { name: /^Tejado/ });
    await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
    await page.mouse.down();
    const scroller = page.locator("[data-gantt]").locator("xpath=ancestor::div[3]");
    const scrolled = await scroller.evaluate((element, taskId) => {
      const bar = document.querySelector(`[data-bar="${taskId}"] rect`)!.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      element.scrollLeft += bar.left - box.left - 20;
      return element.scrollLeft;
    }, roof.taskId);
    expect(scrolled).toBeGreaterThan(0);
    const box = (await name.boundingBox())!;
    // Donde se suelta hay una barra, tapada por la columna.
    const under = (await bar(page, roof.taskId).locator("rect").first().boundingBox())!;
    expect(under.x).toBeLessThan(box.x + 30);
    expect(under.x + under.width).toBeGreaterThan(box.x + 30);
    let sent = 0;
    page.on("request", (request) => {
      if (request.url().includes("dependencies.add")) sent += 1;
    });
    await page.mouse.move(box.x + 30, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect([sent, await page.locator("[data-link]").count()]).toEqual([0, before]);
    await page.reload();
  });

  await test.step("si crece el lienzo a mitad del arrastre, se mueve lo que se ve", async () => {
    const box = (await bar(page, roof.taskId).locator("rect").first().boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + DAY, y, { steps: 3 });
    const early = await add("Permisos", { startDate: `${YEAR}-01-04`, dueDate: `${YEAR}-01-05` });
    await expect(gantt(page).getByRole("link", { name: /^Permisos/ })).toBeVisible();
    await page.mouse.up();
    await expect.poll(() => datesOf(page, roof.taskId)).toEqual([`${YEAR}-03-15`, `${YEAR}-03-18`]);
    await mutate(page, "tasks.trash", { taskId: early.taskId });
    await expect(gantt(page).getByRole("link", { name: /^Permisos/ })).toHaveCount(0);
  });

  await test.step("pulsar una barra abre su tarea, y al cerrarla se vuelve", async () => {
    await bar(page, roof.taskId).locator("rect").first().click();
    await page.waitForURL("**/t/**");
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Tejado" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.waitForURL("**?vista=gantt");
    await expect(bar(page, roof.taskId)).toBeInViewport();
  });

  await test.step("con muchas, solo se pintan las que se ven", async () => {
    for (let n = 1; n <= 40; n += 1) await add(`Remate ${n}`, { dueDate: `${YEAR}-04-01` });
    await page.reload();
    await expect(bar(page, walls.taskId)).toBeVisible();
    expect(await page.locator("[data-bar]").count()).toBeLessThan(35);
    const last = gantt(page).getByRole("link", { name: /^Remate 40/ });
    await expect(last).toHaveCount(0);
    await page.locator("[data-gantt]").hover({ position: { x: 400, y: 200 } });
    await page.mouse.wheel(0, 5000);
    await expect(last).toBeVisible();
  });

  await test.step("con el teclado, la tarea con el foco no queda bajo la cabecera", async () => {
    await gantt(page)
      .getByRole("link", { name: /^Remate 40/ })
      .focus();
    for (let n = 0; n < 15; n += 1) {
      await page.keyboard.press("Shift+Tab");
      const y = (await page.locator(":focus").boundingBox())!.y;
      const head = (await page.locator("[data-gantt-head]").boundingBox())!;
      expect(y).toBeGreaterThanOrEqual(head.y + head.height - 1);
    }
  });

  await test.step("si la barra sale de la vista a mitad del arrastre, se suelta igual", async () => {
    await page.reload();
    const box = (await bar(page, walls.taskId).locator("rect").first().boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + DAY, y, { steps: 3 });
    await page.mouse.wheel(0, 5000);
    await expect(bar(page, walls.taskId)).toHaveCount(0);
    await page.mouse.up();
    await expect
      .poll(() => datesOf(page, walls.taskId))
      .toEqual([`${YEAR}-03-08`, `${YEAR}-03-14`]);
    await page.mouse.wheel(0, -5000);
    await pull(page, walls.taskId, "move", -1);
    await expect
      .poll(() => datesOf(page, walls.taskId))
      .toEqual([`${YEAR}-03-07`, `${YEAR}-03-13`]);
  });

  await test.step("a11y.axe-pages, en claro y en oscuro", async () => {
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator("html")).toHaveClass(new RegExp(colorScheme));
      expect(await violations(page), colorScheme).toEqual([]);
    }
    expect(await textOutsideCatalog(page)).toEqual([]);
  });

  await test.step("en móvil, la lista con sus fechas", async () => {
    await page.setViewportSize({ width: 375, height: 3000 });
    await page.goto(url);
    await page.getByRole("link", { name: "Gantt" }).click();
    await page.waitForURL("**?vista=gantt");
    await expect(gantt(page).getByRole("link", { name: /^Muros.*7 mar.*13 mar/ })).toBeVisible();
    await expect(page.locator("[data-gantt]")).toHaveCount(0);
    expect(await overflow(page)).toBe(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await violations(page)).toEqual([]);
  });
});

test("calendar.drag-without-permission (gantt)", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const { add, url, workspaceId, project } = await setUpBoard(page, "ildefonsa@foco.test", "GAP");
  const { taskId } = await add("Fachada", { startDate: `${YEAR}-03-08`, dueDate: `${YEAR}-03-12` });
  const other = await add("Zanja", { startDate: `${YEAR}-03-15`, dueDate: `${YEAR}-03-17` });
  const guest = await (await browser.newContext()).newPage();
  // Sin tiempo real: su página no se entera de que ha perdido el permiso.
  await guest.routeWebSocket(/\/ws$/, () => undefined);
  const { invitationId } = await mutate<{ invitationId: string }>(page, "invitations.create", {
    workspaceId,
    email: "zanja@foco.test",
    role: "guest",
    grant: { resourceType: "project", resourceId: project.projectId, level: "edit" },
  });
  await signUp(guest, "zanja@foco.test");
  await guest.goto(await linkFromMailbox(guest, "zanja@foco.test", "/verificar?token="));
  await guest.getByRole("button", { name: "Confirmar mi email" }).click();
  await expect
    .poll(async () => (await guest.request.get("/api/auth/get-session")).text())
    .toContain("zanja");
  // Tras confirmar, la página se va sola a su inicio: sin esperarla, cortaría la siguiente navegación.
  await guest.waitForURL((address) => !address.pathname.startsWith("/verificar"));
  await mutate(guest, "invitations.accept", { invitationId });
  await guest.goto(`${url}?vista=gantt`);
  await expect(bar(guest, taskId)).toBeInViewport();

  sql(`UPDATE grants SET level = 'view' WHERE resource_id = '${project.projectId}'`);
  const before = (await bar(guest, taskId).boundingBox())!.x;
  await pull(guest, taskId, "move", 2);
  await expect(toast(guest, "ha vuelto a su día")).toBeVisible();
  await expect.poll(async () => (await bar(guest, taskId).boundingBox())!.x).toBe(before);
  expect(await datesOf(page, taskId)).toEqual([`${YEAR}-03-08`, `${YEAR}-03-12`]);

  // Con la página ya al día, ni se intenta: no hay de dónde tirar.
  let writes = 0;
  guest.on("request", (request) => {
    if (/tasks\.update|dependencies\.add/.test(request.url())) writes += 1;
  });
  await guest.reload();
  await expect(bar(guest, other.taskId)).toBeInViewport();
  await expect(guest.locator("[data-grip]")).toHaveCount(0);
  await pull(guest, taskId, "move", 2);
  expect(writes).toBe(0);
  expect(await datesOf(page, taskId)).toEqual([`${YEAR}-03-08`, `${YEAR}-03-12`]);
  // Pulsar una barra la abre igual.
  await bar(guest, taskId).locator("rect").first().click();
  await guest.waitForURL("**/t/**");
});
