// adv.guest.session-sweep: la sesión de un guest contra toda la API, con lo de su propio workspace que
// nadie le ha compartido. Recorre el router, así que cada procedimiento nuevo entra solo.
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  addChecklistItem,
  createChecklist,
  createFolder,
  createLogger,
  createTag,
  type SessionLimiter,
  startFocus,
} from "@foco/core";
import { addAttachment } from "../../core/test/attachments";
import { addAutomation } from "../../core/test/automations";
import { addField } from "../../core/test/fields";
import { addComment } from "../../core/test/comments";
import { createTestDb, type TestDb } from "../../core/test/db";
import { createWorld, SPARE_RESOURCES, type World } from "../../core/test/fixtures/world";
import { session } from "../../core/test/invitations";
import { mentioned } from "../../core/test/notifications";
import { issueToken } from "../../core/test/tokens";
import { procedures } from "../test/procedures";
import { createApiHandler } from "./handler";

const SECRET = "Solo del equipo";
/** Una regla que se puede guardar en cualquier proyecto. */
const RULE = {
  trigger: { type: "task_created" },
  conditions: [],
  actions: [{ type: "comment", template: "Escrito por otra persona" }],
};
let db: TestDb;
let world: World;
type Values = Record<string, unknown>;
/** Un valor real, y oculto para los guests, para cada campo que nombra algo. */
let hidden: Values;
/** Con lo que se acompaña: lo que sí se les ha compartido. */
let shared: Values;

beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  const { member, admin, outsider } = world.people;
  const { interno, tablero } = world.work.boards;
  const nomina = world.work.tasks.nomina.id;
  const portada = world.work.tasks.portada.id;
  const projectId = SPARE_RESOURCES.focProject;
  await db.execute(`UPDATE projects SET name = '${SECRET}' WHERE id = '${projectId}'`);
  await db.execute(`UPDATE boards SET name = '${SECRET}' WHERE project_id = '${projectId}'`);
  await db.execute(
    `UPDATE tasks SET title = '${SECRET}', description_md = '${SECRET}' WHERE id = '${nomina}'`,
  );
  const { rows } = await db.execute(`SELECT number FROM tasks WHERE id = '${nomina}'`);
  const actor = session(member);
  const workspaceId = world.workspaces.foc;
  const inTask = async (taskId: string, name: string) => {
    const { checklistId } = await createChecklist(db, { actor, taskId, name });
    const { itemId } = await addChecklistItem(db, { actor, taskId, checklistId, text: name });
    const commentId = await addComment(db, { taskId, authorId: member, bodyMd: name });
    return { checklistId, itemId, commentId, replyTo: commentId, cursor: commentId };
  };
  const { folderId } = await createFolder(db, { actor, projectId, name: SECRET });
  const { tagId } = await createTag(db, { actor, workspaceId, name: SECRET });
  const { tagId: known } = await createTag(db, { actor, workspaceId, name: "Conocido" });
  const { session: focus } = await startFocus(db, { actor, kind: "focus", taskId: nomina });
  const file = { workspaceId, uploadedBy: member };
  const { id: attachmentId } = await addAttachment(db, { ...file, taskId: nomina });
  // En una tarea compartida, pero sin publicar: solo existe para quien lo subió.
  const { id: draft } = await addAttachment(db, { ...file, taskId: portada });
  const { token } = await issueToken(db, {
    actor,
    name: SECRET,
    scopes: ["read"],
    expiresInDays: null,
  });
  const { fieldId } = await addField(db, { projectId, name: SECRET });
  const visibleField = await addField(db, {
    projectId: world.resources.project,
    name: "A la vista",
  });
  const automationId = await addAutomation(db, {
    projectId,
    createdBy: admin,
    name: SECRET,
    rule: RULE,
  });
  hidden = {
    automationId,
    fieldId,
    notificationId: await mentioned(db, world, "member"),
    tokenId: token.tokenId,
    invitationId: world.invitations.outsiderToFoc,
    ...(await inTask(nomina, SECRET)),
    projectId,
    resourceId: projectId,
    folderId,
    boardId: interno.boardId,
    columnId: interno.columns.done,
    targetColumnId: interno.columns.done,
    afterColumnId: interno.columns.closed,
    taskId: nomina,
    afterTaskId: nomina,
    otherTaskId: nomina,
    parentId: nomina,
    ref: `FOC-${String(rows[0]!["number"])}`,
    tagId,
    attachmentId,
    attachmentIds: [draft],
    sessionId: focus!.id,
    userId: admin,
    toUserId: outsider,
    userIds: [outsider],
    add: [outsider],
  };
  shared = {
    fieldId: visibleField.fieldId,
    ...(await inTask(portada, "A la vista")),
    projectId: world.resources.project,
    resourceId: world.resources.project,
    folderId: world.work.folders.lanzamiento,
    boardId: tablero.boardId,
    columnId: tablero.columns.not_started,
    targetColumnId: tablero.columns.done,
    afterColumnId: null,
    taskId: portada,
    afterTaskId: null,
    otherTaskId: world.work.tasks.texto.id,
    parentId: null,
    ref: "FOC-1",
    tagId: known,
    attachmentIds: [],
    userIds: [],
    add: [],
  };
});
afterAll(() => db.close());

/** Lo que no nombra nada, para que la entrada valga. */
const plain = (): Values => ({
  workspaceId: world.workspaces.foc,
  upTo: crypto.randomUUID(),
  relation: "blocks",
  remove: [],
  resourceType: "project",
  key: "FOC",
  confirmKey: "FOC",
  trashedAt: "0",
  tasks: 0,
  slug: "foco",
  title: "Escrito por un guest",
  name: "Escrito por un guest",
  newTag: "Escrito por un guest",
  text: "equipo",
  bodyMd: "Escrito por un guest",
  changes: { title: "Escrito por un guest" },
  type: "text",
  value: "Escrito por un guest",
  role: "member",
  level: "view",
  category: "done",
  kind: "focus",
  expiresInDays: 30,
  email: "ajena@foco.test",
  scopes: ["read"],
  done: true,
  enabled: true,
  rule: RULE,
  rrule: "FREQ=DAILY",
  seriesId: crypto.randomUUID(),
  mode: "done",
  watching: true,
  from: "2026-12-01",
  to: "2026-12-31",
});

/** Lo mismo, con ids y claves que no son de nadie. */
const missing = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(missing);
  return typeof value === "string" && value.startsWith("FOC-") ? "FOC-9999" : crypto.randomUUID();
};

function senderFor(userId: string) {
  const free: SessionLimiter = { consume: async () => {}, ensureWithin: async () => {} };
  const handler = createApiHandler({
    services: {
      db,
      appUrl: "http://foco.test",
      signupEmails: [],
      mailer: { invitation: async () => {}, ownershipTransfer: async () => {} },
    },
    readSession: async () => ({
      sessionId: crypto.randomUUID(),
      userId,
      activeWorkspaceId: world.workspaces.foc,
    }),
    log: createLogger({ service: "test", level: "silent" }),
    limiter: free,
    invalidTokens: free,
    publicReads: free,
    emails: free,
  });
  return async ({ path, type }: { path: string; type: string }, input: Values) => {
    const url = `http://foco.test/api/trpc/${path}`;
    const headers = { "content-type": "application/json", origin: "http://foco.test" };
    const body = JSON.stringify(input);
    const response = await handler(
      type === "query"
        ? new Request(`${url}?${new URLSearchParams({ input: body }).toString()}`, { headers })
        : new Request(url, { method: "POST", headers, body }),
    );
    // El id de cada petición no dice nada.
    const text = (await response.text()).replace(/"requestId":"[^"]*",?/, "");
    return { status: response.status, text };
  };
}

/** Un cursor solo dice desde dónde seguir: uno ajeno no enseña nada, y no se busca de quién es. */
const ONLY_POSITION = new Set(["cursor"]);
/** La invitación de otra persona se enseña a quien tiene su enlace, y aceptarla dice que no es suya
 * (auth.invitation-accepted-by-other-email). */
const BY_LINK = new Set(["invitations.preview", "invitations.accept"]);
/** Las mutaciones que no nombran nada que pueda estar oculto: solo la propia cuenta o el workspace, que un
 * guest sí conoce; y las invitaciones, que nunca puede crear. Una nueva tiene que entrar aquí o traer su
 * valor en `hidden`. */
const NAMELESS = [
  "focus.updateSettings",
  "invitations.create",
  "notifications.markAllRead",
  "notifications.updateSettings",
  "projects.create",
  "session.setActive",
  "tags.create",
  "tokens.create",
  "workspaces.create",
  "workspaces.delete",
  "workspaces.leave",
  "workspaces.rename",
];

test("adv.guest.session-sweep: lo que nadie le ha compartido se contesta como lo que no existe", async () => {
  const wrong: string[] = [];
  let tried = 0;
  const nameless = new Set<string>();
  for (const who of ["guestView", "guestComment", "guestEdit"] as const) {
    const send = senderFor(world.people[who]);
    for (const procedure of procedures) {
      if (BY_LINK.has(procedure.path)) continue;
      for (const fields of procedure.forms) {
        const names = fields.filter((field) => field in hidden);
        const pick = (values: Values) =>
          Object.fromEntries(fields.filter((f) => f in values).map((f) => [f, values[f]]));
        const rest = pick(plain());
        if (names.length === 0) {
          // Sin nada que nombrar: si lee, que no lo enseñe.
          if (procedure.type !== "query") {
            nameless.add(procedure.path);
            continue;
          }
          const { status, text } = await send(procedure, rest);
          if (text.includes(SECRET) || status >= 500)
            wrong.push(`${who} ${procedure.path}: ${text}`);
          continue;
        }
        // Todo oculto, y cada cosa oculta junto a lo que sí puede ver.
        for (const secret of [names, ...names.map((name) => [name])]) {
          const accepted = [
            { ...rest, ...pick(shared) },
            { ...rest, ...pick(hidden) },
          ]
            .map((base) => ({
              ...base,
              ...Object.fromEntries(secret.map((name) => [name, hidden[name]])),
            }))
            .find(procedure.accepts);
          const where = `${who} ${procedure.path} [${secret.join()}]`;
          if (accepted === undefined) {
            wrong.push(`${where}: entrada incompleta`);
            continue;
          }
          const real = await send(procedure, accepted);
          const none = await send(procedure, {
            ...accepted,
            ...Object.fromEntries(secret.map((name) => [name, missing(hidden[name])])),
          });
          tried += 1;
          if (real.text.includes(SECRET)) wrong.push(`${where}: ${real.text}`);
          if (real.status >= 500 || none.status >= 500) {
            wrong.push(`${where}: ${real.status} ${real.text} · ${none.status} ${none.text}`);
          }
          if (secret.every((name) => ONLY_POSITION.has(name))) continue;
          if (real.status < 400 || real.status >= 500 || real.status !== none.status) {
            wrong.push(`${where}: ${real.status} ${real.text} ≠ ${none.status} ${none.text}`);
          } else if (real.text !== none.text) wrong.push(`${where}: ${real.text} ≠ ${none.text}`);
        }
      }
    }
  }
  expect(wrong.map((line) => line.slice(0, 400))).toEqual([]);
  expect([...nameless].toSorted()).toEqual(NAMELESS);
  expect(tried).toBeGreaterThan(300);
}, 60_000);
