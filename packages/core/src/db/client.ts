// Esquema completo y tipos de conexión de `core`. Vale para node-postgres (servicios) y para
// PGlite (tests): los casos de uso solo ven `Db` y `Tx`.
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";
import * as attachmentTables from "./schema/attachments";
import * as authTables from "./schema/auth";
import * as automationTables from "./schema/automations";
import * as commentTables from "./schema/comments";
import * as devMailboxTables from "./schema/dev-mailbox";
import * as eventTables from "./schema/events";
import * as dependencyTables from "./schema/dependencies";
import * as fieldTables from "./schema/fields";
import * as focusTables from "./schema/focus";
import * as grantTables from "./schema/grants";
import * as notificationTables from "./schema/notifications";
import * as recurrenceTables from "./schema/recurrences";
import * as tokenTables from "./schema/tokens";
import * as workTables from "./schema/work";

export const schema = {
  ...authTables,
  ...grantTables,
  ...eventTables,
  ...devMailboxTables,
  ...workTables,
  ...commentTables,
  ...attachmentTables,
  ...automationTables,
  ...dependencyTables,
  ...fieldTables,
  ...focusTables,
  ...notificationTables,
  ...recurrenceTables,
  ...tokenTables,
};
export type Schema = typeof schema;

/** Lo más que dura una transacción de `core` (`transaction_timeout`, TRD §7): acota cuánto después de
 * su `created_at` puede confirmarse un evento, y con eso la puesta al día al reconectar (D23). */
export const TRANSACTION_TIMEOUT_S = 30;

export type Db = PgDatabase<PgQueryResultHKT, Schema>;
export type Tx = PgTransaction<PgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;
