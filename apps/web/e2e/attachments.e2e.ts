// F3-T05, adjuntos contra `next start`: lo que en los tests de la API depende del servidor de verdad
// (el cuerpo por partes, las cabeceras que añade Next y lo que hace el navegador al abrirlos).
import { readdir } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { E2E_ATTACHMENTS, WEB_URL } from "./support/env";
import { expect, test } from "./support/test";
import { overflow, smallTargets } from "./support/touch";
import { textOutsideCatalog } from "./support/visible-text";

const MB = 1024 * 1024;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("sube por partes, corta a 25 MB y nunca enseña un SVG en línea", async ({ page }) => {
  test.setTimeout(120_000);
  const { task } = await setUpBoard(page, "petronila@foco.test", "PET");
  const target = `/api/attachments?task=${task.key}`;
  const headers = (name: string) => ({
    origin: WEB_URL,
    "content-type": "application/octet-stream",
    "x-foco-file-name": encodeURIComponent(name),
  });
  const upload = async (data: Buffer, name: string) => {
    const response = await page.request.post(target, { headers: headers(name), data });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()) as { attachmentId: string; contentType: string };
  };

  // Uno grande llega entero.
  const big = Buffer.alloc(24 * MB, "foco");
  const { attachmentId: bigId } = await upload(big, "grande.bin");
  const back = await page.request.get(`/api/attachments/${bigId}`);
  expect((await back.body()).equals(big)).toBe(true);

  // attachments.oversize-declared-vs-real: 60 MB sin decir cuánto mide.
  const before = await readdir(E2E_ATTACHMENTS);
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const cut = await new Promise<number>((resolve, reject) => {
    let sent = 0;
    let answered = false;
    const request = httpRequest(`${WEB_URL}${target}`, {
      method: "POST",
      headers: { ...headers("enorme.bin"), cookie },
    });
    request.on("response", (response) => {
      answered = true;
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    // Tras la respuesta el servidor cierra: lo que quedara por mandar falla.
    request.on("error", (error) => (answered ? undefined : reject(error)));
    const more = () => {
      if (answered || request.destroyed) return;
      // Sin terminar el cuerpo: si el servidor lo esperase entero, no contestaría nunca.
      if (sent >= 60) return;
      sent += 1;
      request.write(Buffer.alloc(MB), () => setImmediate(more));
    };
    more();
  });
  expect(cut).toBe(413);
  expect(await readdir(E2E_ATTACHMENTS)).toEqual(before);

  // attachments.svg-and-html-never-inline: abrirlo lo descarga, no lo enseña.
  const { attachmentId: svgId } = await upload(Buffer.from(SVG), "dibujo.svg");
  const svg = await page.request.get(`/api/attachments/${svgId}`);
  expect(svg.headers()).toMatchObject({
    "content-type": "application/octet-stream",
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
  });
  expect(svg.headers()["content-security-policy"]).toContain("sandbox");
  const download = page.waitForEvent("download");
  await page.goto(`/api/attachments/${svgId}`).catch(() => {});
  expect((await download).suggestedFilename()).toBe("dibujo.svg");

  const { attachmentId: pngId, contentType } = await upload(PNG, "plano.png");
  expect(contentType).toBe("image/png");
  const image = await page.goto(`/api/attachments/${pngId}`);
  expect(image!.headers()["content-disposition"]).toContain("inline");
  expect(image!.headers()["content-security-policy"]).toContain("sandbox");
});

// F3-T06, adjuntar desde un comentario (FLUJO §18).
test("adjunta a un comentario con progreso, también en el móvil", async ({ page }) => {
  test.setTimeout(120_000);
  const { task } = await setUpBoard(page, "restituta@foco.test", "RES");
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(`/t/${task.key}`);
  const section = page.getByRole("region", { name: "Comentarios", exact: true });
  const button = (name: string | RegExp) => section.getByRole("button", { name, exact: true });
  const choose = (...files: { name: string; mimeType: string; buffer: Buffer }[]) =>
    section.locator('input[type="file"]').last().setInputFiles(files);
  const pending = section.getByRole("list", { name: "Archivos de este comentario" });
  const png = { name: "plano.png", mimeType: "image/png", buffer: PNG };
  const svg = { name: "dibujo.svg", mimeType: "image/svg+xml", buffer: Buffer.from(SVG) };
  await expect(button("Adjuntar")).toBeVisible();

  // Mientras se sube, se ve el progreso y no se puede publicar.
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/api/attachments?*", async (route) => {
    await held;
    await route.continue();
  });
  await choose(png, svg);
  await expect(pending.getByRole("progressbar", { name: "Subiendo plano.png" })).toBeVisible();
  await section.getByLabel("Escribe un comentario").fill("Van los planos");
  await button("Comentar").click();
  await expect(
    section.getByText("Aún se están subiendo archivos.", { exact: false }),
  ).toBeVisible();
  release();
  await expect(pending.getByText("Subido", { exact: true })).toHaveCount(2);

  // Uno demasiado grande no llega a salir; se quita y se puede seguir.
  const huge = Buffer.alloc(25 * MB + 1);
  await choose({ name: "enorme.zip", mimeType: "application/zip", buffer: huge });
  await expect(pending.getByText("Pesa más de 25 MB.")).toBeVisible();
  await button("Comentar").click();
  await expect(
    section.getByText("Hay archivos que no se han subido.", { exact: false }),
  ).toBeVisible();

  // mobile.touch-targets-min-size
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);
  // A la vista entero: axe cuenta como pequeño lo que la barra de abajo tapa a medias.
  await button("Adjuntar").evaluate((element) => element.scrollIntoView({ block: "center" }));
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await violations(page), colorScheme).toEqual([]);
  }
  expect(await textOutsideCatalog(page)).toEqual([]);

  await button("Quitar enorme.zip").click();
  await expect(button("Adjuntar")).toBeFocused();
  await button("Comentar").click();
  await expect(pending).toHaveCount(0);
  const attached = section.getByRole("list", { name: "Archivos adjuntos" });
  await expect(attached.getByRole("link")).toHaveCount(2);
  const image = attached.getByRole("link", { name: /plano\.png/ });
  await image.scrollIntoViewIfNeeded();
  await expect
    .poll(() => image.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1);
  // El SVG no se enseña: se descarga.
  const file = attached.getByRole("link", { name: /dibujo\.svg/ });
  await expect(file.locator("img")).toHaveCount(0);
  // Con algo a medio escribir tampoco pregunta: no se sale de la página.
  await section.getByLabel("Escribe un comentario").fill("A medias");
  const download = page.waitForEvent("download");
  await file.click();
  expect((await download).suggestedFilename()).toBe("dibujo.svg");
  await expect(page.getByText("Hay cambios sin guardar en la tarea.")).toHaveCount(0);
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);
  expect(await textOutsideCatalog(page)).toEqual([]);

  // Cancelar una respuesta quita lo que se había subido con ella.
  await section.getByRole("button", { name: /^Responder a/ }).click();
  await section
    .locator('form:has-text("Escribe una respuesta") input[type="file"]')
    .setInputFiles([png]);
  await expect(pending.getByText("Subido", { exact: true })).toBeVisible();
  const removed = page.waitForResponse((response) => response.url().includes("attachments.remove"));
  await button("Cancelar").click();
  expect((await removed).status()).toBe(200);

  // Si falla la red, se reintenta.
  await page.unroute("**/api/attachments?*");
  await page.route("**/api/attachments?*", (route) => route.abort(), { times: 1 });
  await choose(png);
  await expect(pending.getByText("No se ha podido subir.", { exact: false })).toBeVisible();
  await button("Reintentar plano.png").click();
  await expect(pending.getByText("Subido", { exact: true })).toBeVisible();
});
