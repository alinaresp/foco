// escalation.token-other-workspace: un token limitado a un workspace, de una cuenta que es owner de otro.
// De ese otro no lee, nombra, cuenta ni cambia nada; si la cuenta sale del suyo, deja de existir.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../test/db";
import { createWorld, type World } from "../../test/fixtures/world";
import { addSession, clearFocus, passMinutes } from "../../test/focus";
import { session, token } from "../../test/invitations";
import { notify } from "../../test/notifications";
import { issueToken } from "../../test/tokens";
import { addTask } from "../../test/work";
import type { Actor } from "../auth/can";
import { member, user } from "../db/schema/auth";
import { events } from "../db/schema/events";
import { pomodoroSessions, pomodoroSettings } from "../db/schema/focus";
import { notifications } from "../db/schema/notifications";
import { apiTokens } from "../db/schema/tokens";
import { tasks } from "../db/schema/work";
import { Conflict, Forbidden, NotFound } from "../errors";
import { createComment } from "../usecases/comments/create";
import { completeFocus } from "../usecases/focus/complete";
import { discardFocus } from "../usecases/focus/discard";
import { exportFocus } from "../usecases/focus/export";
import { pauseFocus } from "../usecases/focus/pause";
import { resumeFocus } from "../usecases/focus/resume";
import { startFocus } from "../usecases/focus/start";
import { focusStats } from "../usecases/focus/stats";
import { focusStatus } from "../usecases/focus/status";
import { stopFocus } from "../usecases/focus/stop";
import { leaveWorkspace } from "../usecases/members/leave";
import { listNotifications } from "../usecases/notifications/list";
import { markNotificationRead } from "../usecases/notifications/mark-read";
import { find } from "../usecases/search/find";
import { getTask } from "../usecases/tasks/get";
import { deleteWorkspace } from "../usecases/workspaces/delete";
import { listWorkspaces } from "../usecases/workspaces/list";
import { workspaceByKey } from "../workspaces/by-key";
import { currentToken } from "./current";
import { createToken, listTokens } from "./tokens";
import { verifyToken } from "./verify";

let db: TestDb;
let world: World;
/** Owner de OTR y member de FOC. */
let me: string;
const only = (workspaceId: string | null): Actor =>
  ({ ...token(me), onlyWorkspaceId: workspaceId }) as Actor;
const join = () =>
  db.insert(member).values({ organizationId: world.workspaces.foc, userId: me, role: "member" });
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
  me = world.people.outsider;
  await join();
});
afterAll(() => db.close());

const create = (workspaceId: string | null, userId = me) =>
  issueToken(db, {
    actor: session(userId),
    name: "CLI",
    scopes: ["read", "write", "pomodoro"],
    workspaceId,
    expiresInDays: null,
  });

describe("lo que es de toda la cuenta", () => {
  test("solo existe su workspace, también por su clave", async () => {
    const { foc, otr } = world.workspaces;
    const names = async (actor: Actor) =>
      (await listWorkspaces(db, { actor })).map(({ key }) => key);
    expect(await names(only(foc))).toEqual(["FOC"]);
    expect(await names(only(otr))).toEqual(["OTR"]);
    expect(await names(only(null))).toEqual(["FOC", "OTR"]);
    const byKey = (key: string) => workspaceByKey(db, { userId: me, key, onlyWorkspaceId: foc });
    expect(await byKey("foc")).toBe(foc);
    await expect(byKey("OTR")).rejects.toBeInstanceOf(NotFound);
  });

  test("una tarea de otro no existe, ni por su clave ni por su id, ni sale al buscar", async () => {
    const { foc, otr } = world.workspaces;
    const { factura } = world.work.tasks;
    const actor = only(foc);
    for (const taskId of ["OTR-1", factura.id]) {
      await expect(getTask(db, { actor, taskId })).rejects.toBeInstanceOf(NotFound);
      expect(await getTask(db, { actor: only(otr), taskId })).toMatchObject({ key: "OTR-1" });
    }
    expect(await getTask(db, { actor, taskId: "FOC-1" })).toMatchObject({ key: "FOC-1" });
    await expect(find(db, { actor, workspaceId: otr, text: "OTR-1" })).rejects.toBeInstanceOf(
      NotFound,
    );
    expect((await find(db, { actor, workspaceId: foc, text: "OTR-1" })).tasks).toEqual([]);
  });

  test("los avisos de otro ni salen ni se pueden marcar", async () => {
    const mention = async (who: string, taskId: string) => {
      const [row] = await db.select({ handle: user.handle }).from(user).where(eq(user.id, me));
      await createComment(db, { actor: session(who), taskId, bodyMd: `Hola, @${row!.handle}` });
      return (await notify(db, "comment.created")).get(me)!;
    };
    const here = await mention(world.people.owner, world.work.tasks.portada.id);
    // En OTR no hay nadie más que la mencione.
    await db
      .insert(member)
      .values({ organizationId: world.workspaces.otr, userId: world.people.admin, role: "member" });
    const there = await mention(world.people.admin, world.work.tasks.factura.id);
    const actor = only(world.workspaces.foc);
    const ids = async (who: Actor) =>
      (await listNotifications(db, { actor: who })).notifications.map((one) => one.notificationId);
    expect(await ids(only(null))).toEqual([there, here]);
    expect(await ids(actor)).toEqual([here]);
    await expect(markNotificationRead(db, { actor, notificationId: there })).rejects.toBeInstanceOf(
      NotFound,
    );
    const [row] = await db.select().from(notifications).where(eq(notifications.id, there));
    expect(row!.readAt).toBeNull();
    await markNotificationRead(db, { actor, notificationId: here });
  });
});

describe("el foco", () => {
  beforeEach(() => clearFocus(db, me));

  test("las estadísticas y el CSV solo cuentan lo dedicado a su workspace", async () => {
    const { portada, factura } = world.work.tasks;
    const at = (hour: number) => `2026-01-05T${hour}:00:00Z`;
    await addSession(db, me, { at: at(10), minutes: 25, taskId: portada.id });
    await addSession(db, me, { at: at(12), minutes: 50, taskId: factura.id });
    // Pudo ser de una tarea de otro, eliminada para siempre después.
    await addSession(db, me, { at: at(14), minutes: 5 });
    const january = { from: "2026-01-01", to: "2026-01-31" };
    const actor = only(world.workspaces.foc);
    const stats = await focusStats(db, { actor, ...january });
    expect(stats).toMatchObject({ ms: 25 * 60_000, sessions: 1 });
    expect(stats.tasks).toMatchObject([{ task: { visible: true, key: "FOC-1" }, sessions: 1 }]);
    expect(await focusStats(db, { actor: only(null), ...january })).toMatchObject({ sessions: 3 });
    const csv = JSON.stringify(await exportFocus(db, { actor, ...january }));
    expect(csv).toContain("FOC-1");
    expect(csv).not.toContain("OTR");
    for (const filter of [{ workspaceId: world.workspaces.otr }, { taskId: "OTR-1" }]) {
      await expect(focusStats(db, { actor, ...january, ...filter })).rejects.toBeInstanceOf(
        NotFound,
      );
    }
  });

  test("una sesión de otro ocupa el temporizador, sin decir de qué es, y no se puede cambiar", async () => {
    const actor = only(world.workspaces.foc);
    await expect(startFocus(db, { actor, kind: "focus", taskId: "OTR-1" })).rejects.toBeInstanceOf(
      NotFound,
    );
    await startFocus(db, { actor: session(me), kind: "focus", taskId: "OTR-1" });
    const seen = await focusStatus(db, { actor });
    expect(seen.session).toMatchObject({ status: "running", task: { visible: false } });
    expect(JSON.stringify(seen)).not.toMatch(/OTR|Factura/);
    for (const change of [pauseFocus, resumeFocus, stopFocus, discardFocus]) {
      // Con el id de la sesión o con otro, la misma respuesta.
      for (const sessionId of [seen.session!.id, crypto.randomUUID()]) {
        const error = await change(db, { actor, sessionId }).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(Forbidden);
        expect((error as Forbidden).reason).toBe("focus_elsewhere");
      }
    }
    await expect(startFocus(db, { actor, kind: "focus" })).rejects.toBeInstanceOf(Conflict);
    // Llegada a cero y aún sin cerrar, tampoco la cierra para empezar la suya.
    await passMinutes(db, me, 60);
    await expect(startFocus(db, { actor, kind: "focus" })).rejects.toBeInstanceOf(Conflict);
    expect((await focusStatus(db, { actor: session(me) })).session).not.toBeNull();
    // Terminada, ni eso.
    await stopFocus(db, { actor: session(me) });
    expect((await focusStatus(db, { actor })).ended).toBeNull();
    expect((await focusStatus(db, { actor: only(null) })).ended).toMatchObject({
      task: { visible: true, key: "OTR-1" },
    });
  });

  test("si la tarea se elimina para siempre, la sesión sigue siendo de su workspace", async () => {
    const { foc, otr } = world.workspaces;
    for (const [workspaceId, board, mine] of [
      [otr, world.work.boards.ajeno, false],
      [foc, world.work.boards.tablero, true],
    ] as const) {
      const { id: taskId } = await addTask(db, {
        workspaceId,
        boardId: board.boardId,
        columnId: board.columns.active,
      });
      const actor = only(foc);
      await startFocus(db, { actor: session(me), kind: "focus", taskId });
      await db.delete(tasks).where(eq(tasks.id, taskId));
      const { session: seen } = await focusStatus(db, { actor });
      expect(seen!.task).toEqual(mine ? null : { visible: false });
      const paused = await pauseFocus(db, { actor }).catch((error: unknown) => error);
      if (mine) expect(paused).toMatchObject({ session: { status: "paused" } });
      else expect(paused).toMatchObject({ reason: "focus_elsewhere" });
      await stopFocus(db, { actor: session(me) });
      expect((await focusStats(db, { actor })).sessions).toBe(mine ? 1 : 0);
      // Pedir el suyo por su nombre no cambia el total.
      expect((await focusStats(db, { actor, workspaceId: foc })).sessions).toBe(mine ? 1 : 0);
    }
  });

  test("al migrar, las sesiones que ya habían perdido su tarea recuperan de qué workspace eran", async () => {
    const { foc, otr } = world.workspaces;
    const { ajeno } = world.work.boards;
    const { id: taskId } = await addTask(db, {
      workspaceId: otr,
      boardId: ajeno.boardId,
      columnId: ajeno.columns.active,
    });
    await startFocus(db, { actor: session(me), kind: "focus", taskId });
    await db.delete(tasks).where(eq(tasks.id, taskId));
    await db.update(pomodoroSessions).set({ originWorkspaceId: null });
    const file = new URL("../../drizzle/0041_focus_origin.sql", import.meta.url);
    const [, fill] = (await Bun.file(file).text()).split("--> statement-breakpoint");
    await db.execute(sql.raw(fill!));
    await expect(pauseFocus(db, { actor: only(foc) })).rejects.toMatchObject({
      reason: "focus_elsewhere",
    });
    // Si se borró el workspace entero, con sus eventos, tampoco pasa por una sin tarea.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.delete(events).where(eq(events.workspaceId, otr));
    });
    // Pausarla después deja un evento, ya sin workspace, que no cuenta como empezar sin tarea.
    await pauseFocus(db, { actor: session(me) });
    await db.update(pomodoroSessions).set({ originWorkspaceId: null });
    await db.execute(sql.raw(fill!));
    await expect(resumeFocus(db, { actor: only(foc) })).rejects.toMatchObject({
      reason: "focus_elsewhere",
    });
    // Una sin tarea sigue sin ser de ninguno.
    await stopFocus(db, { actor: session(me) });
    await startFocus(db, { actor: session(me), kind: "focus" });
    await db.execute(sql.raw(fill!));
    await pauseFocus(db, { actor: only(foc) });
  });

  test("tras un descanso iniciado con él, el foco automático no sigue con una tarea de otro", async () => {
    const { foc, otr } = world.workspaces;
    await db.insert(pomodoroSettings).values({ userId: me, autoStartFocus: true });
    try {
      for (const [who, taskId, follows] of [
        [only(foc), "OTR-1", false],
        [only(foc), "FOC-1", true],
        [only(null), "OTR-1", true],
      ] as const) {
        await clearFocus(db, me);
        await startFocus(db, { actor: session(me), kind: "focus", taskId });
        await stopFocus(db, { actor: session(me) });
        const { session: rest } = await startFocus(db, { actor: who, kind: "break" });
        await passMinutes(db, me, rest!.plannedMinutes);
        const [row] = await db
          .select({ generation: pomodoroSessions.timerGeneration })
          .from(pomodoroSessions)
          .where(eq(pomodoroSessions.id, rest!.id));
        await completeFocus(db, { sessionId: rest!.id, generation: row!.generation });
        const next = (await focusStatus(db, { actor: session(me) })).session;
        expect(next).toMatchObject({
          kind: "focus",
          task: follows ? { visible: true, key: taskId } : null,
        });
        // Sin tarea, el que sigue es del mismo workspace que el descanso.
        if (!follows) {
          await expect(pauseFocus(db, { actor: only(otr) })).rejects.toMatchObject({
            reason: "focus_elsewhere",
          });
          await pauseFocus(db, { actor: only(foc) });
        }
      }
    } finally {
      await db.delete(pomodoroSettings);
    }
  });

  test("las suyas, y las que no son de ninguna tarea, las lleva como siempre", async () => {
    const actor = only(world.workspaces.foc);
    for (const taskId of ["FOC-1", undefined]) {
      await startFocus(db, { actor, kind: "focus", ...(taskId === undefined ? {} : { taskId }) });
      await pauseFocus(db, { actor });
      await resumeFocus(db, { actor });
      expect((await stopFocus(db, { actor })).ended).not.toBeNull();
    }
  });
});

describe("crearlo y perderlo", () => {
  beforeEach(async () => {
    await db.delete(apiTokens);
  });

  test("solo para un workspace al que se pertenece, y diciéndolo", async () => {
    const { foc, otr } = world.workspaces;
    for (const workspaceId of [otr, crypto.randomUUID()]) {
      await expect(create(workspaceId, world.people.member)).rejects.toBeInstanceOf(NotFound);
    }
    const unsaid = {
      actor: session(me),
      sessionId: crypto.randomUUID(),
      name: "CLI",
      scopes: ["read"],
      expiresInDays: null,
    };
    await expect(createToken(db, unsaid as never)).rejects.toMatchObject({
      reason: "token_invalid",
      fields: ["workspaceId"],
    });
    expect(await db.select().from(apiTokens)).toEqual([]);

    const all = await create(null);
    expect(all.token.workspace).toBeNull();
    expect(await verifyToken(db, all.value)).toMatchObject({ onlyWorkspaceId: null });
    const { token: made, value } = await create(foc);
    expect(made.workspace).toEqual({ key: "FOC", name: "Foco" });
    expect(await verifyToken(db, value)).toMatchObject({ onlyWorkspaceId: foc });
    const { tokens } = await listTokens(db, { actor: session(me) });
    expect(tokens.map((one) => one.workspace)).toEqual([{ key: "FOC", name: "Foco" }, null]);
    expect(await currentToken(db, { tokenId: made.tokenId, workspaceId: foc })).toMatchObject({
      token: { workspace: { key: "FOC", name: "Foco" } },
    });
  });

  test("al salir de él deja de valer, y volver no lo recupera; el de todos y el de otro siguen", async () => {
    const { foc, otr } = world.workspaces;
    const [bound, other, all] = [await create(foc), await create(otr), await create(null)];
    await leaveWorkspace(db, { actor: session(me), workspaceId: foc });
    await join();
    expect(await verifyToken(db, bound.value)).toBeNull();
    for (const { value } of [other, all]) expect(await verifyToken(db, value)).not.toBeNull();
    expect((await listTokens(db, { actor: session(me) })).tokens).toHaveLength(2);
  });

  test("al borrarse el workspace, también", async () => {
    const { otr } = world.workspaces;
    const [bound, all] = [await create(otr), await create(null)];
    await deleteWorkspace(db, { actor: session(me), workspaceId: otr, confirmKey: "OTR" });
    expect(await verifyToken(db, bound.value)).toBeNull();
    expect(await verifyToken(db, all.value)).not.toBeNull();
    expect(
      await db
        .select()
        .from(member)
        .where(and(eq(member.organizationId, otr), eq(member.userId, me))),
    ).toEqual([]);
  });
});
