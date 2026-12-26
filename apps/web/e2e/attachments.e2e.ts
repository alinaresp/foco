// F3-T05, adjuntos contra `next start`: lo que en los tests de la API depende del servidor de verdad
// (el cuerpo por partes, las cabeceras que añade Next y lo que hace el navegador al abrirlos).
import { readdir } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { setUpBoard } from "./support/board";
import { E2E_ATTACHMENTS, WEB_URL } from "./support/env";
import { expect, test } from "./support/test";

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
