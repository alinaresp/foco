// Rellena el alta como una persona: nombre, handle (si se da; si no, el sugerido) y contraseña, y
// devuelve la respuesta tal como llegó al navegador.
import type { Page, Response } from "@playwright/test";
import { E2E_PASSWORD } from "./env";
import { whileInvited } from "./invited";

interface Fields {
  name: string;
  handle?: string;
  password?: string;
}

async function submit(page: Page, fields: Fields, button: string): Promise<Response> {
  await page.getByLabel("Nombre", { exact: true }).fill(fields.name);
  if (fields.handle !== undefined) await page.getByLabel("Handle").fill(fields.handle);
  await page.getByLabel("Contraseña").fill(fields.password ?? E2E_PASSWORD);
  const response = page.waitForResponse((r) => r.url().endsWith("/api/auth/sign-up/email"));
  await page.getByRole("button", { name: button }).click();
  return response;
}

/** Desde el enlace de una invitación, que trae el email puesto. */
export const signUpWithForm = (page: Page, { email, ...fields }: Fields & { email: string }) =>
  whileInvited(email, async (invitationId) => {
    await page.goto(`/invitacion/${invitationId}`);
    return submit(page, fields, "Aceptar y crear cuenta");
  });

/** En `/registro`, abierto solo para la primera cuenta de la instalación. */
export async function signUpFirst(page: Page, { email, ...fields }: Fields & { email: string }) {
  await page.goto("/registro");
  await page.getByLabel("Email").fill(email);
  return submit(page, fields, "Crear cuenta");
}
