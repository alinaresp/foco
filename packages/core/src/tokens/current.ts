// Con qué token y de qué cuenta es una petición (`foco auth whoami`). Lo puede preguntar cualquier
// token, tenga el scope que tenga: es saber quién es uno mismo.
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { organization, user } from "../db/schema/auth";
import { apiTokens } from "../db/schema/tokens";
import { NotFound } from "../errors";
import type { Scope } from "./values";

export interface CurrentToken {
  account: { handle: string; name: string };
  /** El de `X-Foco-Workspace`, si vino. */
  workspaceId: string | null;
  token: {
    name: string;
    prefix: string;
    scopes: Scope[];
    expiresAt: string | null;
    /** El único que alcanza; `null`, todos los de la cuenta. */
    workspace: { key: string; name: string } | null;
  };
}

export async function currentToken(
  db: Db,
  input: { tokenId: string; workspaceId: string | null },
): Promise<CurrentToken> {
  const [row] = await db
    .select({
      handle: user.handle,
      accountName: user.name,
      name: apiTokens.name,
      prefix: apiTokens.prefix,
      scopes: apiTokens.scopes,
      expiresAt: apiTokens.expiresAt,
      only: { key: organization.key, name: organization.name },
    })
    .from(apiTokens)
    .innerJoin(user, eq(user.id, apiTokens.userId))
    .leftJoin(organization, eq(organization.id, apiTokens.workspaceId))
    .where(eq(apiTokens.id, input.tokenId));
  if (row === undefined) throw new NotFound("token");
  return {
    account: { handle: row.handle, name: row.accountName },
    workspaceId: input.workspaceId,
    token: {
      name: row.name,
      prefix: row.prefix,
      scopes: row.scopes as Scope[],
      expiresAt: row.expiresAt === null ? null : Temporal.Instant.from(row.expiresAt).toString(),
      workspace: row.only,
    },
  };
}
