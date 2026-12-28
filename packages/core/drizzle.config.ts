// drizzle-kit: `bun run db:generate` escribe la siguiente migración en ./drizzle.
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  // Lista explícita: sin barrel (ESTANDARES §4) y sin leer auth.generated.ts.
  schema: [
    "./src/db/schema/auth.ts",
    "./src/db/schema/grants.ts",
    "./src/db/schema/events.ts",
    "./src/db/schema/dev-mailbox.ts",
    "./src/db/schema/work.ts",
    "./src/db/schema/dependencies.ts",
    "./src/db/schema/fields.ts",
    "./src/db/schema/automations.ts",
    "./src/db/schema/recurrences.ts",
    "./src/db/schema/comments.ts",
    "./src/db/schema/attachments.ts",
    "./src/db/schema/focus.ts",
    "./src/db/schema/notifications.ts",
    "./src/db/schema/tokens.ts",
  ],
  out: "./drizzle",
  casing: "snake_case",
  strict: true,
  verbose: true,
});
