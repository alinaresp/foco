// Que en una página no esté nada de lo que quien mira no debe saber: ni a la vista ni en lo que el
// servidor le mandó para pintarla.
import { expect, type Page } from "@playwright/test";

export async function expectNothing(
  page: Page,
  secrets: readonly string[],
  where: string,
): Promise<void> {
  const html = await page.content();
  const response = await page.request.get(page.url());
  const sent = await response.text();
  for (const secret of secrets) {
    expect(html.includes(secret), `${where}: «${secret}» en la página`).toBe(false);
    expect(sent.includes(secret), `${where}: «${secret}» en la respuesta`).toBe(false);
  }
}
