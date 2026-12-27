// La limpieza de adjuntos (TRD D41, D104): qué se va, qué se queda y que no sale de su directorio.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { mkdir, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { addAttachment, bytes, publishAttachment, tempStorage } from "../../test/attachments";
import { addComment } from "../../test/comments";
import { createTestDb, type TestDb } from "../../test/db";
import { createWorld, type World } from "../../test/fixtures/world";
import { attachmentRemovals } from "../db/schema/attachments";
import { cleanAttachments } from "./cleanup";

let db: TestDb;
let world: World;
let temp: Awaited<ReturnType<typeof tempStorage>>;
let root: string;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  temp = await tempStorage();
  root = join(temp.dir, "archivos");
  await mkdir(root);
});
afterAll(async () => {
  await db.close();
  await temp.remove();
});

/** Deja un archivo como si llevara esas horas ahí. */
async function age(path: string, hours: number) {
  const seconds = Temporal.Now.instant().subtract({ hours }).epochMilliseconds / 1000;
  await utimes(path, seconds, seconds);
}
async function attachment(hours: number) {
  const row = await addAttachment(db, {
    workspaceId: world.workspaces.foc,
    taskId: world.work.tasks.portada.id,
    uploadedBy: world.people.member,
  });
  await temp.storage.put(row.storageKey, bytes("contenido"));
  await age(join(root, row.storageKey), hours);
  await db.execute(sql`UPDATE attachments SET created_at = now() - make_interval(hours => ${hours})
                       WHERE id = ${row.id}`);
  return row;
}
const loose = async (name: string, hours: number) => {
  await writeFile(join(root, name), "suelto");
  await age(join(root, name), hours);
  return name;
};

test("retira lo caducado y los huérfanos de más de un día, y nada más", async () => {
  const comment = await addComment(db, {
    taskId: world.work.tasks.portada.id,
    authorId: world.people.member,
  });
  const published = await attachment(100);
  await publishAttachment(db, published.id, comment);
  const draft = await attachment(2);
  const expired = await attachment(30);
  const orphanOld = await loose(crypto.randomUUID(), 25);
  const orphanNew = await loose(crypto.randomUUID(), 23);
  const partOld = await loose(`${crypto.randomUUID()}.part`, 25);
  const partNew = await loose(`${crypto.randomUUID()}.part`, 1);

  // De uno en uno, para pasar también por varias tandas.
  expect(await cleanAttachments(db, temp.storage, { batch: 1 })).toEqual({
    expired: 1,
    removed: 0,
    orphans: 2,
  });
  // El archivo del caducado espera un día más: la copia de la base aún puede tener su fila.
  const kept = [published.storageKey, draft.storageKey, orphanNew, partNew];
  expect(await temp.files()).toEqual([...kept, expired.storageKey].toSorted());
  expect([orphanOld, partOld].some((name) => kept.includes(name))).toBe(false);

  await db.execute(sql`UPDATE attachment_removals SET removed_at = now() - interval '25 hours'`);
  expect(await cleanAttachments(db, temp.storage, { batch: 1 })).toEqual({
    expired: 0,
    removed: 1,
    orphans: 0,
  });
  expect(await temp.files()).toEqual(kept.toSorted());
  expect(await db.select().from(attachmentRemovals)).toEqual([]);
});

test("un apunte cuyo archivo ya no está se retira igual", async () => {
  await db.execute(sql`INSERT INTO attachment_removals (storage_key, workspace_id, size_bytes, removed_at)
                       VALUES (${crypto.randomUUID()}, ${world.workspaces.foc}, 5, now() - interval '2 days')`);
  expect(await cleanAttachments(db, temp.storage)).toMatchObject({ removed: 1 });
  expect(await db.select().from(attachmentRemovals)).toEqual([]);
});

test("un archivo que no se puede borrar no detiene a los demás, y sigue apuntado", async () => {
  const stuck = crypto.randomUUID();
  const fine = [crypto.randomUUID(), crypto.randomUUID()];
  await mkdir(join(root, stuck));
  for (const key of fine) await loose(key, 30);
  const orphan = await loose(crypto.randomUUID(), 30);
  for (const [i, key] of [stuck, ...fine].entries()) {
    await db.execute(sql`INSERT INTO attachment_removals (storage_key, workspace_id, size_bytes, removed_at)
                         VALUES (${key}, ${world.workspaces.foc}, 5, now() - make_interval(days => ${9 - i}))`);
  }
  await expect(cleanAttachments(db, temp.storage, { batch: 1 })).rejects.toThrow(
    "1 archivos sin borrar",
  );
  const left = await temp.files();
  for (const key of [...fine, orphan]) expect(left).not.toContain(key);
  const pending = await db.select({ key: attachmentRemovals.storageKey }).from(attachmentRemovals);
  expect(pending).toEqual([{ key: stuck }]);
  await rm(join(root, stuck), { recursive: true });
  expect(await cleanAttachments(db, temp.storage)).toMatchObject({ removed: 1 });
});

test("muchos que no se pueden borrar tampoco tapan a los siguientes", async () => {
  const stuck: string[] = Array.from({ length: 120 }, () => crypto.randomUUID());
  const fine = await loose(crypto.randomUUID(), 30);
  // Todos a la vez, y el que sí se puede, el último.
  await db.execute(sql`INSERT INTO attachment_removals (storage_key, workspace_id, size_bytes, removed_at)
                       VALUES (${fine}, ${world.workspaces.foc}, 5, now() - interval '2 days')`);
  for (const key of stuck) {
    await db.execute(sql`INSERT INTO attachment_removals (storage_key, workspace_id, size_bytes, removed_at)
                         VALUES (${key}, ${world.workspaces.foc}, 5, '2036-01-01'::timestamptz - interval '20 years')`);
  }
  const storage = {
    ...temp.storage,
    delete: async (key: string) => {
      if (stuck.includes(key)) throw new Error("EIO");
      await temp.storage.delete(key);
    },
  };
  await expect(cleanAttachments(db, storage, { batch: 7 })).rejects.toThrow(
    "120 archivos sin borrar",
  );
  expect(await temp.files()).not.toContain(fine);
  expect(await db.select().from(attachmentRemovals)).toHaveLength(120);
  expect(await cleanAttachments(db, temp.storage)).toMatchObject({ removed: 120 });
});

test("attachments.path-outside-dir: la limpieza no sale del directorio ni toca lo que no es suyo", async () => {
  const outside = join(temp.dir, "fuera");
  await mkdir(outside);
  const names = [crypto.randomUUID(), `${crypto.randomUUID()}.part`];
  for (const name of names) {
    await writeFile(join(outside, name), "no tocar");
    await age(join(outside, name), 1_000);
  }
  // Enlaces hacia fuera con nombre de adjunto, una carpeta y archivos con otro nombre.
  const inside = [crypto.randomUUID(), `${crypto.randomUUID()}.part`, crypto.randomUUID()];
  await symlink(join(outside, names[0]!), join(root, inside[0]!));
  await symlink(join(outside, names[1]!), join(root, inside[1]!));
  await symlink(outside, join(root, inside[2]!));
  const folder = crypto.randomUUID();
  await mkdir(join(root, folder));
  await writeFile(join(root, folder, names[0]!), "no tocar");
  await age(join(root, folder, names[0]!), 1_000);
  const others = [await loose("lost+found.txt", 1_000), await loose("nota.part", 1_000)];

  const before = await temp.files();
  expect(await cleanAttachments(db, temp.storage)).toMatchObject({ orphans: 0 });
  expect(await temp.files()).toEqual(before);
  expect(before).toEqual(expect.arrayContaining([...inside, folder, ...others]));
  expect((await readdir(outside)).toSorted()).toEqual(names.toSorted());
  expect(await readdir(join(root, folder))).toEqual([names[0]!]);
});
