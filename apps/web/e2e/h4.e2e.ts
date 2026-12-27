// Historia H4 (PRD §2.3), por pantalla de principio a fin: un cliente recibe la invitación a un proyecto,
// crea su cuenta desde ella, ve ese proyecto y nada más, y comenta mencionando a quien lo invitó, que lo
// ve en la campana y en su buzón. can.guest-people-list-limited y notifications.no-leak-to-guest dentro
// del recorrido.
import { expectNothing } from "./support/leaks";
import { linkFromMailbox, signUp } from "./support/account";
import { mutate, query } from "./support/api";
import { E2E_PASSWORD } from "./support/env";
import { expect, test } from "./support/test";
import { textOutsideCatalog } from "./support/visible-text";

const ANGEL = "fulgencia@foco.test";
const CLIENT = "robustiano@foco.test";
const MEMBER = "escolastica@foco.test";
/** Lo que el cliente no debe leer nunca, en ninguna página ni en ningún aviso. */
const SECRET = ["Nóminas", "Subir sueldos", "Cuentas del año", "escolastica", ANGEL, MEMBER];

test("H4: un cliente revisa un proyecto", async ({ page, browser }) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  // El workspace de quien invita: «Sitio web» y otro proyecto que el cliente no debe conocer.
  await signUp(page, ANGEL);
  await page.goto(await linkFromMailbox(page, ANGEL, "/verificar?token="));
  await page.getByRole("button", { name: "Confirmar mi email" }).click();
  await page.waitForURL("**/w/nuevo");
  await mutate(page, "workspaces.create", { name: "Estudio", key: "EST" });
  const [workspace] = await query<{ workspaceId: string; slug: string }[]>(page, "workspaces.list");
  const { workspaceId, slug } = workspace!;
  const inProject = async (name: string, boardName: string, titles: string[]) => {
    const project = await mutate<{ projectId: string; slug: string }>(page, "projects.create", {
      workspaceId,
      name,
    });
    const board = await mutate<{ boardId: string; slug: string }>(page, "boards.create", {
      projectId: project.projectId,
      name: boardName,
    });
    const tasks = [];
    for (const title of titles) {
      tasks.push(
        await mutate<{ taskId: string; key: string }>(page, "tasks.create", {
          boardId: board.boardId,
          title,
        }),
      );
    }
    return { url: `/w/${slug}/p/${project.slug}/b/${board.slug}`, tasks };
  };
  const site = await inProject("Sitio web", "Portada", ["Elegir la foto"]);
  const payroll = await inProject("Nóminas", "Cuentas del año", ["Subir sueldos"]);
  // Una persona del equipo que no toca el proyecto: el cliente solo la verá al ir a mencionar a alguien,
  // porque todo el equipo tiene acceso.
  await mutate(page, "invitations.create", { workspaceId, email: MEMBER, role: "member" });
  const member = await (await browser.newContext()).newPage();
  const memberLink = await linkFromMailbox(member, MEMBER, "/invitacion/");
  await member.goto(memberLink);
  await signUp(member, MEMBER);
  await member.goto(await linkFromMailbox(member, MEMBER, "/verificar?token="));
  await member.getByRole("button", { name: "Confirmar mi email" }).click();
  await member.waitForURL("**/invitacion/*");
  await member.getByRole("button", { name: "Aceptar", exact: false }).click();
  await member.waitForURL((url) => !url.pathname.startsWith("/invitacion"));

  await test.step("compartir solo «Sitio web», para comentar", async () => {
    await page.goto(site.url);
    const nav = page.getByRole("navigation", { name: "Navegación principal" });
    await nav.getByRole("button", { name: "Acciones de Sitio web" }).click();
    await nav.getByRole("button", { name: "Compartir", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Compartir Sitio web" });
    await dialog.getByLabel("Email", { exact: true }).fill(CLIENT);
    await dialog.getByRole("radio", { name: "Comentar" }).check();
    await dialog.getByRole("button", { name: "Compartir", exact: true }).click();
    await expect(dialog.getByText(`Invitación enviada a ${CLIENT}.`)).toBeVisible();
    await dialog.getByRole("button", { name: "Cerrar" }).click();
  });

  const client = await (await browser.newContext()).newPage();
  await test.step("crea su cuenta desde la invitación", async () => {
    await client.goto(await linkFromMailbox(client, CLIENT, "/invitacion/"));
    await expect(client.getByText("Podrás ver y comentar el proyecto «Sitio web».")).toBeVisible();
    await expectNothing(client, SECRET.slice(0, 4), "la invitación");
    await client.getByLabel("Nombre", { exact: true }).fill("Cliente");
    await client.getByLabel("Contraseña").fill(E2E_PASSWORD);
    await client.getByRole("button", { name: "Aceptar y crear cuenta" }).click();
    await expect(client.getByRole("heading", { name: "Revisa tu email" })).toBeVisible();
    await client.goto(await linkFromMailbox(client, CLIENT, "/verificar?token="));
    await client.getByRole("button", { name: "Confirmar mi email" }).click();
    // La cuenta nació de aceptar: puede llegar ya dentro o tener que pulsar «Aceptar».
    const accept = client.getByRole("button", { name: "Aceptar invitación" });
    const shared = client.getByRole("heading", { level: 1, name: "Compartido conmigo" });
    await expect(accept.or(shared)).toBeVisible();
    if (await accept.isVisible()) await accept.click();
    await client.waitForURL("**/compartido");
  });

  await test.step("ve ese proyecto y nada más", async () => {
    const main = client.getByRole("main");
    await expect(main.getByRole("link")).toHaveCount(1);
    await expectNothing(client, SECRET, "/compartido");
    await main.getByRole("link", { name: /Sitio web/ }).click();
    await client.getByRole("main").getByRole("link", { name: "Portada" }).click();
    await expect(client.getByRole("link", { name: "Elegir la foto" })).toBeVisible();
    await expectNothing(client, SECRET, "el tablero");
    for (const path of [
      payroll.url,
      `/t/${payroll.tasks[0]!.key}`,
      `/w/${slug}/actividad`,
      `/w/${slug}/ajustes/personas`,
    ]) {
      expect((await client.request.get(path)).status(), path).toBe(404);
    }
    // Buscarlo por su nombre o su clave tampoco lo encuentra.
    for (const text of ["sueldos", payroll.tasks[0]!.key]) {
      const { tasks } = await query<{ tasks: unknown[] }>(client, "search.find", {
        workspaceId,
        text,
      });
      expect(tasks, text).toEqual([]);
    }
  });

  await test.step("can.guest-people-list-limited: a quién puede mencionar", async () => {
    const listed = await client.request.get(
      `/api/trpc/people.list?input=${encodeURIComponent(JSON.stringify({ workspaceId }))}`,
    );
    expect([403, 404]).toContain(listed.status());
    const people = await client.request.get(
      `/api/trpc/tasks.people?input=${encodeURIComponent(JSON.stringify({ taskId: site.tasks[0]!.taskId }))}`,
    );
    expect(people.status()).toBe(200);
    const { result } = (await people.json()) as { result: { data: Record<string, string>[] } };
    expect(result.data.map(({ name }) => name).toSorted()).toEqual([
      "Cliente",
      "escolastica",
      "fulgencia",
    ]);
    expect(JSON.stringify(result)).not.toContain("@foco.test");
    const hidden = await client.request.get(
      `/api/trpc/tasks.people?input=${encodeURIComponent(JSON.stringify({ taskId: payroll.tasks[0]!.taskId }))}`,
    );
    expect(hidden.status()).toBe(404);
  });

  await test.step("comenta con una mención, que llega en vivo y por email", async () => {
    const bell = page
      .getByRole("navigation", { name: "Navegación principal" })
      .getByRole("link", { name: /^Notificaciones/ });
    await expect(bell).toHaveAccessibleName("Notificaciones");
    await client.getByRole("link", { name: "Elegir la foto" }).click();
    const field = client.getByLabel("Escribe un comentario");
    await field.pressSequentially("¿Esta foto, @fulg");
    await client
      .getByRole("list", { name: "Personas a las que mencionar" })
      .getByRole("button")
      .click();
    await field.pressSequentially("o la otra?");
    await client.getByRole("button", { name: "Comentar", exact: true }).click();
    await expect(client.locator(".mention")).toHaveText(["@fulgencia"]);
    await expect(bell).toHaveAccessibleName("Notificaciones, 1 sin leer");
    // El email sale antes de leerla en la campana.
    const mailbox = await (await browser.newContext()).newPage();
    const link = await linkFromMailbox(mailbox, ANGEL, `/t/${site.tasks[0]!.key}`);
    await page.goto(link);
    await expect(page.getByText("¿Esta foto,")).toBeVisible();
    await bell.click();
    const notice = page.getByRole("list", { name: "Notificaciones" }).getByRole("listitem");
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText("Cliente te mencionó en un comentario");
    // Al tocarlo lleva a la tarea y queda leído.
    await notice.getByRole("link").click();
    await page.waitForURL(`**/t/${site.tasks[0]!.key}*`);
    await expect(page.getByText("¿Esta foto,")).toBeVisible();
    await expect(bell).toHaveAccessibleName("Notificaciones");
    expect(await textOutsideCatalog(page)).toEqual([]);
  });

  await test.step("notifications.no-leak-to-guest: de lo demás no se entera", async () => {
    // Mencionarlo donde no llega no le avisa ni lo delata; donde llega, sí.
    const { handle } = (
      await query<{ userId: string; handle: string }[]>(page, "tasks.people", {
        taskId: site.tasks[0]!.taskId,
      })
    ).find(({ handle: one }) => one.includes("cliente") || one.includes("robustiano"))!;
    await mutate(page, "comments.create", {
      taskId: payroll.tasks[0]!.taskId,
      bodyMd: `Que no se entere @${handle}`,
    });
    await mutate(page, "comments.create", {
      taskId: site.tasks[0]!.taskId,
      bodyMd: `Esa, @${handle}`,
    });
    await mutate(page, "comments.create", {
      taskId: site.tasks[0]!.taskId,
      bodyMd: `Y dime cuándo, @${handle}`,
    });
    // Por email, las dos que puede leer y ninguna más: cuando llegan, la oculta ya habría salido.
    const mailbox = await (await browser.newContext()).newPage();
    const mails = mailbox.getByRole("listitem").filter({
      has: mailbox.getByTestId("mail-to").getByText(CLIENT, { exact: true }),
    });
    const subjects = async () => {
      await mailbox.goto("/dev/buzon");
      return (await mails.allInnerTexts()).filter((text) => text.includes("te mencionó"));
    };
    await expect.poll(async () => (await subjects()).length, { timeout: 15_000 }).toBe(2);
    for (const subject of await subjects()) expect(subject).toContain(site.tasks[0]!.key);
    const received = [];
    for (const mail of await mails.all()) {
      received.push(await mail.innerText());
      received.push(await mail.frameLocator("iframe").locator("html").innerHTML());
    }
    expect(received.length).toBeGreaterThan(0);
    for (const secret of [...SECRET.slice(0, 4), payroll.tasks[0]!.key, "Que no se entere"]) {
      expect(received.join("\n"), secret).not.toContain(secret);
    }
    await client.goto("/notificaciones");
    const notices = client.getByRole("list", { name: "Notificaciones" }).getByRole("listitem");
    await expect(notices).toHaveCount(2);
    await expect(notices.filter({ hasText: "Elegir la foto" })).toHaveCount(2);
    await expectNothing(client, SECRET, "/notificaciones");
  });
});
