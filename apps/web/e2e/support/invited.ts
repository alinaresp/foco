// Una invitación de verdad mientras dura el alta: salvo la primera cuenta de la instalación, es la única
// forma de entrar (DP-39). Quien invita y su workspace desaparecen después: la cuenta nueva queda como
// las demás pruebas la esperan, sin workspace y sin nada pendiente.
import { randomUUID } from "node:crypto";
import { sql } from "./sql";

export async function whileInvited<T>(
  email: string,
  run: (invitationId: string) => Promise<T>,
): Promise<T> {
  const [host, workspace, invitation] = [randomUUID(), randomUUID(), randomUUID()];
  const mark = host.replaceAll("-", "").slice(0, 12);
  sql(`
    INSERT INTO "user" (id, name, email, handle, email_verified)
      VALUES ('${host}', 'Invita', '${mark}@invita.test', 'invita_${mark}', false);
    INSERT INTO organization (id, name, slug, key)
      VALUES ('${workspace}', 'Invita', 'invita-${mark}',
              translate(upper('${mark.slice(0, 5)}'), '0123456789', 'GHIJKLMNOP'));
    INSERT INTO member (organization_id, user_id, role) VALUES ('${workspace}', '${host}', 'owner');
    INSERT INTO invitation (id, organization_id, email, role, status, inviter_id, expires_at)
      VALUES ('${invitation}', '${workspace}', lower('${email}'), 'member', 'pending', '${host}',
              now() + interval '1 hour');`);
  try {
    return await run(invitation);
  } finally {
    sql(`
      DELETE FROM organization WHERE id = '${workspace}';
      DELETE FROM "user" WHERE id = '${host}';`);
  }
}
