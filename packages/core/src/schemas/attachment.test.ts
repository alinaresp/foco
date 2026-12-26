import { expect, test } from "bun:test";
import { attachmentName } from "./attachment";

test("attachments.filename-path-traversal: el nombre pierde carpetas y caracteres que lo falsean", () => {
  const cases: [string, string | null][] = [
    ["plano.png", "plano.png"],
    ["../../etc/passwd", "passwd"],
    ["C:\\fakepath\\foto.jpg", "foto.jpg"],
    ["informe\u202Egnp.exe", "informegnp.exe"],
    ["a\r\nSet-Cookie: x=1.txt", "aSet-Cookie: x=1.txt"],
    ["cafe\u0301.pdf", "café.pdf"],
    ["  con espacios .txt ", "con espacios .txt"],
    [".env", ".env"],
    ["", null],
    ["..", null],
    ["carpeta/", null],
    ["\0", null],
  ];
  for (const [raw, name] of cases) expect([raw, attachmentName(raw)]).toEqual([raw, name]);
  expect(attachmentName("\ud800.txt")!.isWellFormed()).toBe(true);
});

test("uno larguísimo se corta y conserva su extensión", () => {
  const name = attachmentName(`${"ñ".repeat(500)}.png`)!;
  expect([...name]).toHaveLength(200);
  expect(name.endsWith("ñ.png")).toBe(true);
  expect([...attachmentName(`a.${"b".repeat(500)}`)!]).toHaveLength(200);
});
