// F3-T01, compartir y revocar (FLUJO §17): invitar por email a un proyecto a quien no tiene cuenta, dar
// una tarea a quien ya es guest, avisar de quien ya es del equipo y revocar con el recurso abierto
// (escalation.revoked-grant-mid-session). auth.grant-json-tampering: manipular lo que manda el diálogo
// no da nada.
import type { Page } from "@playwright/test";
import { linkFromMailbox, sessionEmail, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { violations } from "./support/axe";
import { setUpBoard } from "./support/board";
import { expect, test } from "./support/test";
import { textOutsideCatalog } from "./support/visible-text";

const GUEST = "eulalia@foco.test";

async function share(page: Page, email: string, level: "Ver" | "Comentar" | "Editar") {
  const dialog = page.getByRole("dialog", { name: /^Compartir/ });
  await dialog.getByLabel("Email", { exact: true }).fill(email);
  await dialog.getByRole("radio", { name: level, exact: true }).check();
  await dialog.getByRole("button", { name: "Compartir", exact: true }).click();
  return dialog;
}

test("compartir un proyecto y una tarea, y revocar con la tarea abierta", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const { url, slug, project, task } = await setUpBoard(page, "leocadia@foco.test", "LEO");
  await page.goto(url);
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  const actions = nav.getByRole("button", { name: "Acciones de Reforma" });
  const openProject = async () => {
    await actions.click();
    await nav.getByRole("button", { name: "Compartir", exact: true }).click();
  };

  await openProject();
  let dialog = page.getByRole("dialog", { name: "Compartir Reforma" });
  await expect(dialog.getByLabel("Email", { exact: true })).toBeFocused();
  await expect(dialog.getByText("Nadie más que tu equipo tiene acceso.")).toBeVisible();
  await share(page, "no-es-un-email", "Ver");
  await expect(dialog.getByText("Escribe un email válido.")).toBeVisible();
  await share(page, "leocadia@foco.test", "Ver");
  await expect(
    dialog.getByText("leocadia@foco.test ya tiene acceso: es del equipo."),
  ).toBeVisible();

  // Lo que manda el diálogo, manipulado: un proyecto que no es de este workspace, o un nivel inventado.
  for (const forged of [{ resourceId: crypto.randomUUID() }, { level: "owner" }]) {
    await page.route("**/api/trpc/invitations.create**", async (route) => {
      const body = route.request().postDataJSON() as Record<string, { grant: object }>;
      const input = body["0"] ?? (body as unknown as { grant: object });
      input.grant = { ...input.grant, ...forged };
      await route.continue({ postData: JSON.stringify(body) });
    });
    await share(page, GUEST, "Ver");
    await expect(dialog.getByText("No se ha podido completar. Inténtalo otra vez.")).toBeVisible();
    await page.unroute("**/api/trpc/invitations.create**");
  }
  await expect(dialog.getByText(GUEST)).toHaveCount(0);

  await share(page, GUEST, "Comentar");
  await expect(dialog.getByText(`Invitación enviada a ${GUEST}.`)).toBeVisible();
  await expect(dialog.getByText("Invitación pendiente · Comentar")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await textOutsideCatalog(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Cerrar" }).click();
  await expect(actions).toBeFocused();

  // Desde el cajón del móvil, Escape cierra solo el diálogo.
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Mostrar proyectos" }).click();
  await openProject();
  await expect(dialog.getByLabel("Email", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(actions).toBeFocused();
  await page.setViewportSize(desktop);
  await page.goto(url);

  // Archivado, se ve quién tiene acceso, pero no se da.
  await mutate(page, "projects.archive", { projectId: project.projectId });
  await page.goto(`/t/${task.key}`);
  await page.getByRole("button", { name: `Acciones de ${task.key}` }).click();
  await page.getByRole("button", { name: "Compartir", exact: true }).click();
  const closed = page.getByRole("dialog", { name: `Compartir ${task.key}` });
  await expect(closed.getByText(/^Está archivado/)).toBeVisible();
  await expect(closed.getByLabel("Email", { exact: true })).toHaveCount(0);
  await mutate(page, "projects.unarchive", { projectId: project.projectId });

  // Sin cuenta: la crea desde la invitación y ve el proyecto, sin poder compartirlo.
  const guest = await (await browser.newContext()).newPage();
  const link = await linkFromMailbox(guest, GUEST, "/invitacion/");
  await guest.goto(link);
  await expect(guest.getByText("Podrás ver y comentar el proyecto «Reforma».")).toBeVisible();
  await signUp(guest, GUEST);
  await guest.goto(await linkFromMailbox(guest, GUEST, "/verificar?token="));
  await guest.getByRole("button", { name: "Confirmar mi email" }).click();
  await expect.poll(async () => (await sessionEmail(guest))?.emailVerified).toBe(true);
  await mutate(guest, "invitations.accept", {
    invitationId: new URL(link).pathname.split("/").at(-1),
  });
  await guest.goto(url);
  await expect(guest.getByRole("heading", { name: "Obra" })).toBeVisible();
  await expect(guest.getByRole("button", { name: "Acciones de Reforma" })).toHaveCount(0);
  // can.focus-needs-edit: quien solo la comenta la observa, pero no le dedica foco.
  const focus = guest.getByRole("button", { name: "Iniciar foco" });
  // Antes de saber si hay una sesión en marcha no se pinta para nadie.
  const known = guest.waitForResponse((r) => r.url().includes("focus.status") && r.ok());
  await guest.goto(`/t/${task.key}`);
  await (await known).finished();
  await expect(guest.getByRole("button", { name: "Observar" })).toBeEnabled();
  await expect(focus).toHaveCount(0);
  await guest.goto(url);
  await expect(guest.getByRole("heading", { name: "Obra" })).toBeVisible();

  await page.goto(`/w/${slug}/ajustes/personas`);
  await expect(page.getByText("Proyecto · Comentar")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await textOutsideCatalog(page)).toEqual([]);

  // Ya es guest: la tarea se le da al instante.
  await page.goto(`/t/${task.key}`);
  await page.getByRole("button", { name: `Acciones de ${task.key}` }).click();
  await page.getByRole("button", { name: "Compartir", exact: true }).click();
  dialog = page.getByRole("dialog", { name: `Compartir ${task.key}` });
  await expect(dialog.getByText("Puede ver y comentar, por el proyecto")).toBeVisible();
  await share(page, GUEST, "Editar");
  await expect(dialog.getByText(`${GUEST} ya tiene acceso.`)).toBeVisible();
  await expect(dialog.getByText("Puede ver, comentar y editar", { exact: true })).toBeVisible();
  await share(page, GUEST, "Ver");
  await expect(
    dialog.getByText(`${GUEST} ya tiene ese acceso, o uno mayor.`, { exact: false }),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await textOutsideCatalog(page)).toEqual([]);

  // Revocar el proyecto con el tablero abierto: se va sin recargar. La tarea, con su grant, sigue.
  await page.goto(url);
  await openProject();
  dialog = page.getByRole("dialog", { name: "Compartir Reforma" });
  const revoke = async (name: string) => {
    await dialog.getByRole("button", { name: `Revocar el acceso de ${name}` }).click();
    await expect(dialog.getByRole("button", { name: "No, mantener" })).toBeFocused();
    await dialog.getByRole("button", { name: "Sí, revocar" }).click();
    await expect(dialog.getByText(`${name} ya no tiene este acceso.`)).toBeVisible();
  };
  await revoke("eulalia");
  await expect(guest.getByRole("heading", { name: "Obra" })).toHaveCount(0);
  const status = async (path: string) => (await guest.request.get(path)).status();
  expect(await status(url)).toBe(404);
  await guest.goto(`/t/${task.key}`);
  const title = guest.getByRole("heading", { name: /Un título largo/ });
  await expect(title).toBeVisible();
  await expect(focus).toBeVisible();

  // Y la tarea, también abierta.
  await page.goto(`/t/${task.key}`);
  await page.getByRole("button", { name: `Acciones de ${task.key}` }).click();
  await page.getByRole("button", { name: "Compartir", exact: true }).click();
  dialog = page.getByRole("dialog", { name: `Compartir ${task.key}` });
  await revoke("eulalia");
  await expect(title).toHaveCount(0);
  expect(await status(`/t/${task.key}`)).toBe(404);
  const { people } = await query<{ people: { handle: string }[] }>(page, "grants.list", {
    resourceType: "project",
    resourceId: project.projectId,
  });
  expect(people).toEqual([]);
});
