// Tokens personales (TRD §5 y §9): de la cuenta, para todos sus workspaces o para uno solo (D133). Del
// valor solo se guarda su SHA-256 y un prefijo para reconocerlo en la lista.
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { SCOPES } from "../../tokens/values";
import { member, user } from "./auth";

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });
const scopeList = sql.raw(SCOPES.map((scope) => `'${scope}'`).join(", "));

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id")
      .default(sql`uuidv7()`)
      .primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** El único que alcanza; `null`, todos los de la cuenta. */
    workspaceId: uuid("workspace_id"),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    prefix: text("prefix").notNull(),
    scopes: text("scopes").array().notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    expiresAt: instant("expires_at"),
    lastUsedAt: instant("last_used_at"),
    revokedAt: instant("revoked_at"),
  },
  (table) => [
    uniqueIndex("api_tokens_hash_idx").on(table.tokenHash),
    index("api_tokens_user_idx").on(table.userId),
    // A la membresía y no al workspace: al salir de él, o al borrarse, el token se va con ella, y el
    // trigger del borrado cierra sus sockets. Volver no lo recupera.
    foreignKey({
      name: "api_tokens_member_fk",
      columns: [table.workspaceId, table.userId],
      foreignColumns: [member.organizationId, member.userId],
    }).onDelete("cascade"),
    index("api_tokens_workspace_idx").on(table.workspaceId),
    // Nunca el valor en claro, ni por error.
    check("api_tokens_hash_format", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check("api_tokens_prefix_short", sql`length(${table.prefix}) <= 16`),
    check(
      "api_tokens_scopes_valid",
      sql`cardinality(${table.scopes}) > 0 AND ${table.scopes} <@ ARRAY[${scopeList}]::text[]`,
    ),
  ],
);
