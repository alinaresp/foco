// Base de tests: PGlite (PostgreSQL 19 en WebAssembly) con todas las migraciones aplicadas.
// Una por archivo de test (TESTING-ADVERSARIAL §2). Migrar es lo caro: se hace una vez y se guarda una
// copia en la carpeta temporal; los demás archivos la cargan. Otra migración u otra versión de PGlite
// es otra copia. Que las migraciones se aplican de verdad lo prueba db/migrations-pg.test.ts.
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { schema } from "../src/db/client";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

export type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const extensions = { btree_gist };
const copies = join(tmpdir(), "foco-test-db");

/** Nombre de la copia: lo que la base contiene y quién la escribió. */
async function copyName(): Promise<string> {
  const hash = createHash("sha256");
  const pglite = new URL("../package.json", import.meta.resolve("@electric-sql/pglite"));
  hash.update(await readFile(pglite));
  const files = await readdir(migrationsFolder, { recursive: true, withFileTypes: true });
  const paths = files.filter((file) => file.isFile()).map((f) => join(f.parentPath, f.name));
  // La ruta, relativa: dos copias del repo con las mismas migraciones comparten base.
  for (const path of paths.sort()) {
    hash.update(relative(migrationsFolder, path)).update(await readFile(path));
  }
  return `${hash.digest("hex")}.tar`;
}

const DAY_MS = 24 * 60 * 60 * 1000;
let preparing: Promise<Blob> | undefined;
/** En un mismo archivo de test se prepara una sola vez. */
const migratedCopy = () => (preparing ??= readOrMigrate());

async function readOrMigrate(): Promise<Blob> {
  const name = await copyName();
  const path = join(copies, name);
  try {
    return new Blob([await readFile(path)]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const client = new PGlite({ extensions });
  await migrate(drizzle({ client, casing: "snake_case" }), { migrationsFolder });
  const copy = await client.dumpDataDir("none");
  await client.close();
  // Con otro nombre hasta estar entera: varios procesos pueden prepararla a la vez la primera vez. No se
  // esperan entre sí: un bloqueo abandonado pararía los tests por ahorrar un par de segundos.
  await mkdir(copies, { recursive: true });
  const partial = join(copies, `${crypto.randomUUID()}.parcial`);
  await writeFile(partial, new Uint8Array(await copy.arrayBuffer()));
  await rename(partial, path);
  // Las de migraciones anteriores sobran; las recientes pueden ser de otra copia del repo.
  for (const other of await readdir(copies)) {
    if (other === name) continue;
    const old = join(copies, other);
    const { mtimeMs } = await stat(old).catch(() => ({ mtimeMs: Infinity }));
    if (performance.timeOrigin - mtimeMs > 7 * DAY_MS) await rm(old, { force: true });
  }
  return copy;
}

export async function createTestDb() {
  const client = new PGlite({ extensions, loadDataDir: await migratedCopy() });
  const db = drizzle({ client, schema, casing: "snake_case" });
  return Object.assign(db, { client, close: () => client.close() });
}

export interface PgFailure {
  code: string;
  constraint: string | undefined;
}

/** Error de Postgres que lanza `run` (código SQLSTATE y restricción), o `undefined` si no falla. */
export async function pgFailure(run: () => Promise<unknown>): Promise<PgFailure | undefined> {
  try {
    await run();
    return undefined;
  } catch (error) {
    let current: unknown = error;
    while (current instanceof Error) {
      const { code, constraint } = current as { code?: unknown; constraint?: unknown };
      if (typeof code === "string") {
        return { code, constraint: typeof constraint === "string" ? constraint : undefined };
      }
      current = current.cause;
    }
    throw error;
  }
}

/** Código SQLSTATE del error de Postgres que lanza `run`, o `undefined` si no falla. */
export async function sqlState(run: () => Promise<unknown>): Promise<string | undefined> {
  return (await pgFailure(run))?.code;
}

export const SQLSTATE = {
  uniqueViolation: "23505",
  checkViolation: "23514",
  foreignKeyViolation: "23503",
  restrictViolation: "23001",
  exclusionViolation: "23P01",
} as const;
