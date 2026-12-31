// Disparar las reglas por tiempo (TRD D122): por horario, cuando llega su hora, y por vencimiento próximo. El
// worker mira cada pocos segundos; por cada tarea a la que le toca sale un evento `automation.due`, y la
// regla la ejecuta el mismo job que las demás.
import {
  and,
  asc,
  between,
  desc,
  eq,
  exists,
  isNull,
  lte,
  not,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { CronExpressionParser } from "cron-parser";
import type { Db, Tx } from "../db/client";
import { automationDueTasks, automationRuns, automations } from "../db/schema/automations";
import { customFieldDefs, customFieldValues } from "../db/schema/fields";
import { user } from "../db/schema/auth";
import { boards, columns, projects, tasks, taskTags } from "../db/schema/work";
import { NotFound } from "../errors";
import { emitAll } from "../events/emit";
import { isDueSoon } from "../notifications/due";
import {
  type AutomationCondition,
  type AutomationRule,
  automationRule,
  TASKS_PER_FIRING,
} from "../schemas/automation";
import { withTransaction } from "../usecases/define";
import { accountCalendar, calendarAt } from "../work/calendar";
import { resolveProject } from "../work/resolve";

/** La primera vez que toca después de `now` y, si ya se disparó, en un día posterior al de esa vez: la
 * hora que se repite al cambiar el horario no cuenta dos veces. */
export function nextRun(
  cron: string,
  timeZone: string,
  now: Temporal.Instant,
  fired?: Temporal.Instant,
): Temporal.Instant {
  const tz = calendarAt(timeZone, now).timeZone;
  const dayOf = (instant: Temporal.Instant) => instant.toZonedDateTimeISO(tz).toPlainDate();
  const times = CronExpressionParser.parse(cron, { currentDate: now.epochMilliseconds, tz });
  for (;;) {
    const next = Temporal.Instant.fromEpochMilliseconds(times.next().getTime());
    if (fired === undefined || Temporal.PlainDate.compare(dayOf(next), dayOf(fired)) > 0) {
      return next;
    }
  }
}

/** Lo que se guarda de una regla a la que no le toca a ninguna hora. */
export const NO_RUN = { nextAt: null, nextZone: null, lastAt: null };

/** Cuándo le toca a una regla que se guarda, se activa o se acaba de disparar (`fired`). */
export async function firstRun(
  tx: Tx,
  rule: AutomationRule,
  createdBy: string | null,
  now: Temporal.Instant = Temporal.Now.instant(),
  fired?: Temporal.Instant,
): Promise<{ nextAt: string | null; nextZone: string | null; lastAt: string | null }> {
  if (rule.trigger.type !== "schedule") return NO_RUN;
  const { timeZone } = await accountCalendar(tx, createdBy, now);
  return {
    nextAt: nextRun(rule.trigger.cron, timeZone, now, fired).toString(),
    nextZone: timeZone,
    lastAt: fired?.toString() ?? null,
  };
}

const triggerType = sql`${automations.rule}->'trigger'->>'type'`;

/** Las reglas a las que quizá les toca. `expires`: si no se dispara antes de que venza la tarea, ya no se hace. */
export async function timedAutomations(
  db: Db,
  input: { now?: Temporal.Instant },
): Promise<{ automationId: string; expires: boolean }[]> {
  const now = input.now ?? Temporal.Now.instant();
  return db
    .select({ automationId: automations.id, expires: sql<boolean>`${triggerType} = 'due_soon'` })
    .from(automations)
    .where(
      and(
        eq(automations.enabled, true),
        or(
          lte(automations.nextAt, now.toString()),
          sql`${triggerType} = 'due_soon'`,
          // Quien la creó se ha cambiado de zona.
          exists(
            db
              .select({ one: sql`1` })
              .from(user)
              .where(
                and(
                  eq(user.id, automations.createdBy),
                  sql`${automations.nextAt} IS NOT NULL`,
                  sql`${user.timezone} IS DISTINCT FROM ${automations.nextZone}`,
                ),
              ),
          ),
        ),
      ),
    )
    .orderBy(asc(automations.id));
}

/** Lo mismo que decide `applies` al ejecutar, en la consulta: así el tope cuenta solo las que cumplen. */
function holdsSql(tx: Tx, projectId: string, condition: AutomationCondition): SQL {
  switch (condition.type) {
    case "priority":
      return eq(tasks.priority, condition.priority);
    case "column":
      return "columnId" in condition.in
        ? eq(tasks.columnId, condition.in.columnId)
        : eq(columns.category, condition.in.category);
    case "board":
      return eq(tasks.boardId, condition.boardId);
    case "tag":
      return exists(
        tx
          .select({ one: sql`1` })
          .from(taskTags)
          .where(and(eq(taskTags.taskId, tasks.id), eq(taskTags.tagId, condition.tagId))),
      );
    case "field": {
      const { fieldId, value } = condition;
      const stored = (wanted: unknown) =>
        exists(
          tx
            .select({ one: sql`1` })
            .from(customFieldValues)
            .where(
              and(
                eq(customFieldValues.taskId, tasks.id),
                eq(customFieldValues.fieldId, fieldId),
                sql`${customFieldValues.value} = ${JSON.stringify(wanted)}::jsonb`,
              ),
            ),
        );
      const known = exists(
        tx
          .select({ one: sql`1` })
          .from(customFieldDefs)
          .where(and(eq(customFieldDefs.id, fieldId), eq(customFieldDefs.projectId, projectId))),
      );
      // Una casilla sin tocar se ve igual que una sin marcar.
      return and(known, value === false ? not(stored(true)) : stored(value))!;
    }
  }
}

/** A cuántas tareas les toca. Que una regla por horario no encuentre ninguna no es un cambio de dominio: se
 * apunta cuándo le toca la próxima vez, sin evento. */
export function fireAutomation(
  db: Db,
  input: { automationId: string; now?: Temporal.Instant },
): Promise<number> {
  const now = input.now ?? Temporal.Now.instant();
  return withTransaction(db, async (tx) => {
    const mine = eq(automations.id, input.automationId);
    const [found] = await tx
      .select({ projectId: automations.projectId })
      .from(automations)
      .where(mine);
    if (found === undefined) return 0;
    // Como al ejecutarla: nadie cambia la regla hasta que esto confirme.
    const project = await resolveProject(tx, found.projectId, "share").catch((error: unknown) => {
      if (error instanceof NotFound) return null;
      throw error;
    });
    if (project === null) return 0;
    // Bloqueada: otro worker que esperaba ya la encuentra con la hora siguiente.
    const [automation] = await tx.select().from(automations).where(mine).for("no key update");
    if (automation === undefined || !automation.enabled) return 0;
    const parsed = automationRule.safeParse(automation.rule);
    const trigger = parsed.data?.trigger.type;
    if (parsed.data === undefined || (trigger !== "schedule" && trigger !== "due_soon")) {
      await tx.update(automations).set(NO_RUN).where(mine);
      return 0;
    }
    const rule = parsed.data;
    const { timeZone } = await accountCalendar(tx, automation.createdBy, now);
    if (trigger === "schedule") {
      if (automation.nextAt === null) return 0;
      let nextAt = Temporal.Instant.from(automation.nextAt);
      if (automation.nextZone !== timeZone) {
        // Antes de mirar si le toca: a esa hora puede no ser aún la suya en la zona nueva.
        // O haber pasado ya, con el worker parado: se busca desde la última vez que se disparó. Sin
        // ninguna, desde un instante antes: si en la zona nueva es a esa misma hora, le toca.
        const last = automation.lastAt === null ? [] : [Temporal.Instant.from(automation.lastAt)];
        const due = Temporal.Instant.compare(nextAt, now) < 0 ? nextAt : now;
        const since = last[0] ?? due.subtract({ milliseconds: 1 });
        const next = await firstRun(tx, rule, automation.createdBy, since, ...last);
        await tx.update(automations).set(next).where(mine);
        nextAt = Temporal.Instant.from(next.nextAt!);
      }
      if (Temporal.Instant.compare(nextAt, now) > 0) return 0;
      // Tras una parada del worker se dispara una vez, no una por cada hora perdida, y cuenta como la del
      // día en que se dispara. Unos segundos tarde, no: la de las 23:59 es de su día.
      const late = Temporal.Instant.compare(nextAt.add({ hours: 1 }), now) < 0;
      await tx
        .update(automations)
        .set(await firstRun(tx, rule, automation.createdBy, now, late ? now : nextAt))
        .where(mine);
    }
    if (project.archived) return 0;

    const { projectId, workspaceId } = project;
    // Con holgura para cualquier zona; cuáles de verdad, se mira después.
    const day = now.toZonedDateTimeISO("UTC").toPlainDate();
    const soon =
      trigger === "schedule"
        ? undefined
        : and(
            between(
              tasks.dueDate,
              day.subtract({ days: 1 }).toString(),
              day.add({ days: 2 }).toString(),
            ),
            not(
              exists(
                tx
                  .select({ one: sql`1` })
                  .from(automationDueTasks)
                  .where(
                    and(
                      eq(automationDueTasks.automationId, automation.id),
                      eq(automationDueTasks.taskId, tasks.id),
                      eq(automationDueTasks.dueDate, tasks.dueDate),
                      sql`${automationDueTasks.dueTime} IS NOT DISTINCT FROM ${tasks.dueTime}`,
                    ),
                  ),
              ),
            ),
          );
    // Con más tareas que el tope, cada vez las que más llevan esperando: ninguna se queda sin turno. Un
    // intento fallido también lo gasta (DP-30). Los ids de las ejecuciones van en orden de tiempo.
    const lastRun = tx
      .select({ id: automationRuns.id })
      .from(automationRuns)
      .where(
        and(eq(automationRuns.automationId, automation.id), eq(automationRuns.taskId, tasks.id)),
      )
      .orderBy(desc(automationRuns.id))
      .limit(1);
    const query = tx
      .select({
        taskId: tasks.id,
        boardId: tasks.boardId,
        title: tasks.title,
        dueDate: tasks.dueDate,
        dueTime: tasks.dueTime,
      })
      .from(tasks)
      .innerJoin(columns, eq(columns.id, tasks.columnId))
      .innerJoin(boards, eq(boards.id, tasks.boardId))
      .innerJoin(projects, eq(projects.id, boards.projectId))
      .where(
        and(
          eq(projects.id, projectId),
          isNull(tasks.deletedAt),
          notInArray(columns.category, ["done", "closed"]),
          soon,
          ...rule.conditions.map((condition) => holdsSql(tx, projectId, condition)),
        ),
      )
      .orderBy(...(trigger === "schedule" ? [sql`${lastRun} ASC NULLS FIRST`] : []), asc(tasks.id));
    const rows =
      trigger === "schedule"
        ? await query.limit(TASKS_PER_FIRING)
        : (await query)
            .filter(
              ({ dueDate, dueTime }) =>
                dueDate !== null && isDueSoon({ dueDate, dueTime }, timeZone, now),
            )
            // Las demás, en la siguiente pasada.
            .slice(0, TASKS_PER_FIRING);
    if (rows.length === 0) return 0;
    if (trigger === "due_soon") {
      await tx.insert(automationDueTasks).values(
        rows.map(({ taskId, dueDate, dueTime }) => ({
          automationId: automation.id,
          taskId,
          dueDate: dueDate!,
          dueTime,
        })),
      );
    }
    await emitAll(
      tx,
      rows.map(({ taskId, boardId, title, dueDate, dueTime }) => ({
        type: "automation.due" as const,
        workspaceId,
        projectId,
        boardId,
        taskId,
        actor: { userId: null, client: "system" as const },
        payload: {
          automationId: automation.id,
          trigger,
          title,
          ...(rule.trigger.type === "schedule"
            ? { cron: rule.trigger.cron }
            : { due: { dueDate: dueDate!, dueTime } }),
        },
      })),
    );
    return rows.length;
  });
}
