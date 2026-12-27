import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bytes, tempStorage } from "../../test/attachments";
import { createLocalStorage } from "./storage";

let temp: Awaited<ReturnType<typeof tempStorage>>;
beforeAll(async () => {
  temp = await tempStorage();
});
afterAll(() => temp.remove());

const read = async (key: string) => {
  const file = await temp.storage.getStream(key);
  return file === null ? null : { size: file.size, text: await new Response(file.stream).text() };
};

test("guarda, lee, lista y borra", async () => {
  const { storage } = temp;
  const key = crypto.randomUUID();
  expect(await storage.stat(key)).toBeNull();
  expect(await Array.fromAsync(storage.list())).toEqual([]);
  await storage.put(key, bytes("hola ", "mundo"));
  expect(await read(key)).toEqual({ size: 10, text: "hola mundo" });
  expect(await storage.stat(key)).toMatchObject({
    size: 10,
    modifiedAt: expect.any(Temporal.Instant),
  });
  expect(await Array.fromAsync(storage.list())).toEqual([key]);
  expect(await storage.freeBytes()).toBeGreaterThan(0);

  // Una descarga que se deja sin leer no impide borrarlo.
  await storage.getStream(key);
  await storage.delete(key);
  await storage.delete(key);
  expect(await read(key)).toBeNull();
  expect(await temp.files()).toEqual([]);
});

test("un archivo mayor que un trozo sale entero", async () => {
  const key = crypto.randomUUID();
  const big = crypto.getRandomValues(new Uint8Array(65_000));
  const parts = Array.from({ length: 10 }, () => big);
  await temp.storage.put(key, bytes(...parts));
  const { stream, size } = (await temp.storage.getStream(key))!;
  const got = new Uint8Array(await new Response(stream).arrayBuffer());
  expect(size).toBe(650_000);
  expect(Buffer.from(got).equals(Buffer.concat(parts))).toBe(true);
  await temp.storage.delete(key);
});

test("una clave repetida no sustituye lo que ya había", async () => {
  const key = crypto.randomUUID();
  await temp.storage.put(key, bytes("primero"));
  await expect(temp.storage.put(key, bytes("segundo"))).rejects.toThrow("EEXIST");
  expect(await read(key)).toMatchObject({ text: "primero" });
  expect(await temp.files()).toEqual([key]);
  await temp.storage.delete(key);
});

test("si se corta a mitad no queda nada", async () => {
  async function* broken() {
    yield new Uint8Array(1_000);
    throw new Error("se fue");
  }
  await expect(temp.storage.put(crypto.randomUUID(), broken())).rejects.toThrow("se fue");
  expect(await temp.files()).toEqual([]);
});

test("attachments.path-outside-dir: una clave manipulada no lee, escribe ni borra nada", async () => {
  const outside = join(temp.dir, "secreto");
  await writeFile(outside, "no tocar");
  const keys = [
    "../secreto",
    outside,
    `../archivos/${crypto.randomUUID()}`,
    `${crypto.randomUUID()}/../../secreto`,
    `${crypto.randomUUID()}.part`,
    crypto.randomUUID().toUpperCase().replace(/^./, "A"),
    ".",
    "",
    `${crypto.randomUUID()}\0`,
  ];
  for (const key of keys) {
    const { storage } = temp;
    const uses = [
      () => storage.put(key, bytes("x")),
      () => storage.getStream(key),
      () => storage.stat(key),
      () => storage.delete(key),
    ];
    for (const use of uses) await expect(use()).rejects.toThrow("clave de adjunto no válida");
  }
  expect(await Bun.file(outside).text()).toBe("no tocar");
  expect(await temp.files()).toEqual([]);
});

test("attachments.path-outside-dir: un enlace simbólico con nombre de clave no lleva fuera", async () => {
  const outside = join(temp.dir, "secreto");
  await writeFile(outside, "no tocar");
  const root = join(temp.dir, "enlaces");
  await mkdir(root);
  const key = crypto.randomUUID();
  await symlink(outside, join(root, key));
  const storage = createLocalStorage(root);
  await expect(storage.getStream(key)).rejects.toThrow("ELOOP");
  expect(await Array.fromAsync(storage.list())).toEqual([]);
});
