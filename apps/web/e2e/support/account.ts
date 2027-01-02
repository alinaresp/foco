// Alta por la API de Better Auth desde el contexto del navegador (comparte sus cookies, como un
// formulario de registro) y lectura del buzón de desarrollo.
import { expect, type Page } from "@playwright/test";
import { E2E_PASSWORD, WEB_URL } from "./env";
import { whileInvited } from "./invited";

/** Una zona horaria donde ahora son las doce y pico: lo que se cuenta por días no cambia de día a mitad
 * de una prueba. En `Etc/GMT` el signo va al revés: `Etc/GMT-3` va tres horas por delante de UTC. */
export function noonZone(now = new Date()): string {
  const ahead = 12 - now.getUTCHours();
  return ahead === 0 ? "UTC" : `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
}

/** El alta tal cual, sin invitar a nadie; devuelve lo que contesta. */
export async function signUpAlone(
  page: Page,
  email: string,
  timezone = "Europe/Madrid",
): Promise<string> {
  const handle = email.split("@")[0]!;
  const response = await page.request.post("/api/auth/sign-up/email", {
    headers: { origin: WEB_URL },
    data: { name: handle, email, password: E2E_PASSWORD, handle, timezone },
  });
  expect(response.status()).toBe(200);
  return response.text();
}

/** Alta de alguien a quien se ha invitado. */
export async function signUp(page: Page, email: string, timezone?: string): Promise<void> {
  await whileInvited(email, () => signUpAlone(page, email, timezone));
}

export async function signIn(page: Page, email: string): Promise<number> {
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin: WEB_URL },
    data: { email, password: E2E_PASSWORD },
  });
  return response.status();
}

/** Enlace del email más reciente para `to` que lleve a `path`, leído en /dev/buzon. */
export async function linkFromMailbox(page: Page, to: string, path: string): Promise<string> {
  const mail = page
    .getByRole("listitem")
    .filter({ has: page.getByTestId("mail-to").getByText(to, { exact: true }) });
  const link = mail.first().frameLocator("iframe").locator(`a[href*="${path}"]`).first();
  // El email sale después de responder a quien lo pidió, y el buzón no se actualiza solo.
  await expect(async () => {
    await page.goto("/dev/buzon");
    await expect(link).toBeAttached({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  const href = await link.getAttribute("href");
  if (href === null) throw new Error(`sin enlace a ${path} para ${to}`);
  return href;
}

export async function sessionEmail(
  page: Page,
): Promise<{ email: string; emailVerified: boolean } | null> {
  // Sin la cookie cacheada (60 s): una sesión cerrada se ve cerrada al momento.
  const response = await page.request.get("/api/auth/get-session?disableCookieCache=true");
  const body = (await response.json()) as {
    user?: { email: string; emailVerified: boolean };
  } | null;
  return body?.user === undefined
    ? null
    : { email: body.user.email, emailVerified: body.user.emailVerified };
}
