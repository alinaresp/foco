import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { type EmailMessage, InvalidEmailError, renderEmail } from "./render";

const URL_OK = "https://foco.test/verificar?token=abc";

/** Las etiquetas que ponen las plantillas; cualquier otra vino de un dato. */
const TEMPLATE_TAGS = new Set([
  "html",
  "head",
  "meta",
  "body",
  "div",
  "table",
  "tbody",
  "tr",
  "td",
  "p",
  "a",
  "span",
  "i",
  "hr",
  "link",
  "style",
]);

const tagsIn = (html: string) =>
  [...html.replace(/<!DOCTYPE[^>]*>/i, "").matchAll(/<([a-zA-Z][\w:-]*)/g)].map((match) =>
    match[1]!.toLowerCase(),
  );

const ABOUT = ["mention", "assignment", "reply", "comment", "task_moved", "shared"] as const;

const everyKind = (value: string): EmailMessage[] => [
  { kind: "verify-email", to: "ana@foco.test", name: value, url: URL_OK },
  { kind: "reset-password", to: "ana@foco.test", name: value, url: URL_OK },
  {
    kind: "invitation",
    to: "ana@foco.test",
    inviterName: value,
    workspaceName: value,
    access: { kind: "role", role: "member" },
    expiresInDays: 7,
    url: URL_OK,
  },
  {
    kind: "ownership-transfer",
    to: "ana@foco.test",
    name: value,
    previousOwnerName: value,
    workspaceName: value,
    url: URL_OK,
  },
  ...ABOUT.flatMap((about): EmailMessage[] =>
    [
      { type: "task" as const, key: "FOC-1", title: value },
      { type: "project" as const, name: value },
    ].map((resource) => ({
      kind: "notification",
      to: "ana@foco.test",
      notificationId: "0190a000-0000-7000-8000-000000000001",
      about,
      actorName: value,
      client: "web" as const,
      resource,
      columnName: value,
      url: URL_OK,
    })),
  ),
];

const HOSTILE = [
  "<script>alert(1)</script>",
  '<img src=x onerror="alert(1)">',
  '"><svg onload=alert(1)>',
  '</p><a href="javascript:alert(1)">clic</a>',
  "<!-- --><style>body{display:none}</style>",
  "{{constructor.constructor('alert(1)')()}}",
];

describe("xss.email-templates-escape", () => {
  test("los nombres y workspaces hostiles salen escapados en todas las plantillas", async () => {
    for (const value of HOSTILE) {
      for (const message of everyKind(value)) {
        const email = await renderEmail(message);
        expect(tagsIn(email.html).filter((tag) => !TEMPLATE_TAGS.has(tag))).toEqual([]);
        expect(email.html).not.toContain("<script");
        // El texto escapado puede decir «onerror=»; lo que no puede haber es un atributo así.
        expect(email.html).not.toMatch(/<[^>]*\son\w+\s*=/i);
        expect(email.html).not.toMatch(/href\s*=\s*["']?\s*javascript:/i);
        if (value.includes("<")) expect(email.html).toContain("&lt;");
      }
    }
  });

  test("xss.email-names-not-linked: una dirección dentro de un nombre no se puede volver un enlace", async () => {
    // Lo que un lector de correo convierte en enlace por su cuenta.
    const linked = /https?:\/\/|www\.\w|[\w-][.。．｡][a-z]{2,}|[\w.]+@\w/i;
    for (const value of [
      "Premio en https://malo.example/entra",
      "www.malo.example",
      "malo.example",
      "malo。example",
      "ayuda@malo.example",
    ]) {
      for (const message of everyKind(value)) {
        const { html, text, subject } = await renderEmail(message);
        const seen = `${html.replace(/<[^>]+>/g, " ")} ${text}`.replaceAll(
          /https:\/\/foco\.test\/[\w/?=]*/g,
          "",
        );
        expect(seen).not.toMatch(linked);
        // Se lee igual, y el asunto no cambia: ahí no hay nada que tocar.
        if (message.kind !== "verify-email" && message.kind !== "reset-password") {
          expect(text.replaceAll("\u2060", "").replace(/\s+/g, " ")).toContain(value);
          expect(subject).not.toContain("\u2060");
        }
      }
    }
  });

  test("ninguna cadena (propiedad) añade etiquetas ni atributos al HTML", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ unit: "binary", minLength: 1, maxLength: 60 }).filter((s) => s.trim() !== ""),
        async (value) => {
          // Un dato que solo tiene controles o espacios usa el texto de respaldo: nunca falla.
          const rendered = await Promise.all(everyKind(value).map(renderEmail));
          for (const email of rendered) {
            expect(tagsIn(email.html).filter((tag) => !TEMPLATE_TAGS.has(tag))).toEqual([]);
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  test("el asunto es una sola línea: sin saltos ni controles de un nombre", async () => {
    const email = await renderEmail({
      kind: "invitation",
      to: "ana@foco.test",
      inviterName: "Eva\r\nBcc: todos@foco.test",
      workspaceName: "Estudio\u202Eoculto\u0000",
      access: { kind: "guest" },
      expiresInDays: 7,
      url: URL_OK,
    });
    expect(email.subject).not.toMatch(/[\r\n\u202E]/);
    expect(email.subject.includes(String.fromCharCode(0))).toBe(false);
    expect(email.subject).toBe("Eva Bcc: todos@foco.test te invitó a Estudio oculto");
    expect(email.text).not.toContain("\u202E");
  });

  test("un nombre que queda vacío al limpiarlo no impide el email: saludo genérico", async () => {
    for (const name of ["\u200D", "\u0000\u0001", "\u202E\u2028"]) {
      const email = await renderEmail({
        kind: "verify-email",
        to: "ana@foco.test",
        name,
        url: URL_OK,
      });
      expect(email.text).toContain("Hola:");
      const invite = await renderEmail({
        kind: "invitation",
        to: "ana@foco.test",
        inviterName: name,
        workspaceName: name,
        access: { kind: "guest" },
        expiresInDays: 7,
        url: URL_OK,
      });
      expect(invite.subject).toBe("Alguien te invitó a un workspace");
    }
  });

  test("los unificadores (ZWNJ, ZWJ) se conservan; los cambios de dirección, no", async () => {
    const persian = "علی\u200Cرضا";
    const family = "Ana \u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    for (const name of [persian, family]) {
      const email = await renderEmail({
        kind: "verify-email",
        to: "ana@foco.test",
        name,
        url: URL_OK,
      });
      expect(email.text).toContain(name);
    }
    const email = await renderEmail({
      kind: "verify-email",
      to: "ana@foco.test",
      name: "Ana\u202Egnp.exe\u2066x",
      url: URL_OK,
    });
    expect(email.text).not.toMatch(/[\u202E\u2066]/);
  });

  test("con nombres al límite, el asunto conserva la invitación y el workspace", async () => {
    const email = await renderEmail({
      kind: "invitation",
      to: "ana@foco.test",
      inviterName: "e".repeat(5000),
      workspaceName: "Estudio",
      access: { kind: "guest" },
      expiresInDays: 7,
      url: URL_OK,
    });
    expect(email.subject.endsWith("… te invitó a Estudio")).toBe(true);
  });

  test("los párrafos con datos de persona se parten en pantallas estrechas", async () => {
    const name = "x".repeat(150);
    const email = await renderEmail({
      kind: "verify-email",
      to: "ana@foco.test",
      name,
      url: URL_OK,
    });
    const paragraph = email.html.match(new RegExp(`<p style="([^"]*)">Hola, ${name}:</p>`));
    expect(paragraph?.[1]).toContain("overflow-wrap:anywhere");
  });

  test("un nombre enorme se acorta", async () => {
    const email = await renderEmail({
      kind: "verify-email",
      to: "ana@foco.test",
      name: "a".repeat(5000),
      url: URL_OK,
    });
    expect(email.html).not.toContain("a".repeat(201));
  });

  test("solo enlaces http(s) absolutos; javascript:, data:, relativos o con comillas se rechazan", async () => {
    for (const url of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "/verificar?token=x",
      'https://foco.test/a"onmouseover="alert(1)',
      "https://foco.test/a b",
      "https://usuario:clave@foco.test/",
      "vbscript:msgbox(1)",
    ]) {
      const attempt = renderEmail({ kind: "verify-email", to: "ana@foco.test", name: "Ana", url });
      await expect(attempt).rejects.toBeInstanceOf(InvalidEmailError);
    }
  });

  test("un destinatario con varias direcciones o cabeceras se rechaza", async () => {
    for (const to of ["ana@foco.test, eva@foco.test", "ana@foco.test\r\nBcc: x@y.z", "ana", ""]) {
      const attempt = renderEmail({ kind: "verify-email", to, name: "Ana", url: URL_OK });
      await expect(attempt).rejects.toBeInstanceOf(InvalidEmailError);
    }
  });

  test("un aviso dice quién, qué y dónde; sin cuenta detrás, «Alguien»", async () => {
    const about = (message: Partial<Extract<EmailMessage, { kind: "notification" }>>) =>
      renderEmail({
        kind: "notification",
        to: "ana@foco.test",
        notificationId: "0190a000-0000-7000-8000-000000000001",
        about: "mention",
        actorName: "Eva",
        client: "web",
        resource: { type: "task", key: "FOC-7", title: "Portada" },
        columnName: null,
        url: URL_OK,
        ...message,
      });
    const mention = await about({});
    expect(mention.subject).toBe("Eva te mencionó en FOC-7 · Portada");
    expect(mention.idempotencyKey).toBe("notification/0190a000-0000-7000-8000-000000000001");
    expect(mention.text).not.toContain("Si no fuiste tú");
    // Y a dónde ir para no recibirlos.
    expect(mention.html).toContain(`href="${new URL("/ajustes/notificaciones", URL_OK).href}"`);
    const moved = await about({ about: "task_moved", columnName: "En curso", actorName: null });
    expect(moved.subject).toBe("Alguien cambió de columna FOC-7 · Portada");
    expect(moved.text).toContain("Alguien movió a «En curso» una tarea que observas:");
    const ruled = await about({ about: "comment", actorName: null, client: "automation" });
    expect(ruled.subject).toBe("Automatización comentó en FOC-7 · Portada");
    const due = await about({ about: "due_soon", actorName: null, client: "system" });
    expect(due.subject).toBe("Vence pronto: FOC-7 · Portada");
    const paused = await about({
      about: "automation_paused",
      actorName: null,
      client: "system",
      resource: { type: "project", name: "Web" },
    });
    expect(paused.subject).toBe("Foco pausó una automatización de Web");
    const shared = await about({ about: "shared", resource: { type: "project", name: "Web" } });
    expect(shared.subject).toBe("Eva te compartió Web");
    expect(shared.text).toContain("Eva te compartió este proyecto:");
  });

  test("cada plantilla lleva su enlace, en el botón y en el texto plano", async () => {
    for (const message of everyKind("Ana")) {
      const email = await renderEmail(message);
      expect(email.html).toContain(`href="${URL_OK.replace("&", "&amp;")}"`);
      expect(email.text).toContain(URL_OK);
      expect(email.subject.length).toBeGreaterThan(0);
    }
  });
});
