// Las ejecuciones de una regla, de la última a la primera y por páginas: cómo acabó cada una, por qué y
// sobre qué tarea. Owner y admin.
import { and, desc, eq, lt } from "drizzle-orm";
import { type Actor, authorize } from "../../auth/can";
import { automationRuns, automations, type RUN_OUTCOMES } from "../../db/schema/automations";
import { organization } from "../../db/schema/auth";
import { tasks } from "../../db/schema/work";
import { Invalid, NotFound } from "../../errors";
import { RUNS_PER_PAGE } from "../../schemas/automation";
import { uuidOrNull } from "../../schemas/id";
import { accountCalendar } from "../../work/calendar";
import { resolveProject } from "../../work/resolve";
import { readUseCase } from "../define";

export interface AutomationRun {
  runId: string;
  createdAt: string;
  outcome: (typeof RUN_OUTCOMES)[number];
  /** Por qué no hizo nada; `null` si lo hizo. */
  reason: string | null;
  /** Con su título de hoy; `null` si ya no existe. */
  task: { key: string; title: string } | null;
}

export interface AutomationRuns {
  runs: AutomationRun[];
  /** Para pedir las anteriores; `null` si no hay más. */
  before: string | null;
  /** La de quien mira, para las fechas. */
  timeZone: string;
}

export const listAutomationRuns = readUseCase(
  "automations.runs",
  async (
    tx,
    input: { actor: Actor; automationId: string; before: string | null },
  ): Promise<AutomationRuns> => {
    const { actor } = input;
    const id = uuidOrNull(input.automationId);
    if (id === null) throw new NotFound("automation");
    const [automation] = await tx
      .select({ projectId: automations.projectId })
      .from(automations)
      .where(eq(automations.id, id));
    if (automation === undefined) throw new NotFound("automation");
    const project = await resolveProject(tx, automation.projectId);
    await authorize(tx, actor, "automation.manage", project);
    const before = input.before === null ? null : uuidOrNull(input.before);
    if (input.before !== null && before === null) throw new Invalid("cursor_invalid", ["before"]);
    const rows = await tx
      .select({
        runId: automationRuns.id,
        createdAt: automationRuns.createdAt,
        outcome: automationRuns.outcome,
        reason: automationRuns.reason,
        key: organization.key,
        number: tasks.number,
        title: tasks.title,
      })
      .from(automationRuns)
      .leftJoin(tasks, eq(tasks.id, automationRuns.taskId))
      .leftJoin(organization, eq(organization.id, tasks.workspaceId))
      .where(
        and(
          eq(automationRuns.automationId, id),
          before === null ? undefined : lt(automationRuns.id, before),
        ),
      )
      .orderBy(desc(automationRuns.id))
      .limit(RUNS_PER_PAGE + 1);
    const page = rows.slice(0, RUNS_PER_PAGE);
    const { timeZone } = await accountCalendar(tx, actor.via === "system" ? null : actor.userId);
    return {
      runs: page.map(({ key, number, title, ...run }) => ({
        ...run,
        task:
          key === null || number === null || title === null
            ? null
            : { key: `${key}-${number}`, title },
      })),
      before: rows.length > RUNS_PER_PAGE ? page.at(-1)!.runId : null,
      timeZone,
    };
  },
);
