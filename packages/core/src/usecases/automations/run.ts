// Ejecutar una regla por un evento (TRD D118), si es de su proyecto, está activa y se cumple. Sus
// acciones se hacen todas o ninguna, con los permisos de este momento de quien la creó. Si falla una,
// queda dicho por qué; si es porque esa persona ya no puede, la regla se pausa
// (can.automation-uses-creator-permissions).
import { and, count, eq, ne, or } from "drizzle-orm";
import { type Actor, can } from "../../auth/can";
import { applies, arrivedAt, type TaskFacts, triggers } from "../../automations/evaluate";
import { performAll } from "../../automations/perform";
import { automationActor, automationFields } from "../../automations/rules";
import type { Tx } from "../../db/client";
import { automationRuns, automations } from "../../db/schema/automations";
import { events } from "../../db/schema/events";
import { columns, tasks, taskTags } from "../../db/schema/work";
import { Conflict, Forbidden, Invalid, NotFound } from "../../errors";
import { emit as emitEvent } from "../../events/emit";
import { parseStored, storedColumns, type StoredEvent } from "../../events/outbox";
import {
  type AutomationRule,
  automationRule,
  CHAIN_DEPTH_MAX,
  CHAIN_RUNS_MAX,
} from "../../schemas/automation";
import { uuidOrNull } from "../../schemas/id";
import { fieldsOf, fieldValuesOf } from "../../work/fields";
import { resolveProject } from "../../work/resolve";
import { type ResolvedTask, writableTask } from "../../work/tasks";
import { NothingChanged, writeUseCase } from "../define";

export type RunOutcome =
  /** No tocaba: ni se intentó. */
  | { outcome: "skipped" }
  | { outcome: "done" }
  | { outcome: "failed"; reason: string }
  | { outcome: "paused" }
  /** Habría tocado, pero la cadena de reglas es demasiado larga. */
  | { outcome: "cut" };

async function factsOf(tx: Tx, task: ResolvedTask, event: StoredEvent): Promise<TaskFacts> {
  const [row] = await tx
    .select({ priority: tasks.priority, dueDate: tasks.dueDate, dueTime: tasks.dueTime })
    .from(tasks)
    .where(eq(tasks.id, task.taskId));
  const tagged = await tx
    .select({ tagId: taskTags.tagId })
    .from(taskTags)
    .where(eq(taskTags.taskId, task.taskId));
  const arrived = arrivedAt(event);
  const known = await tx
    .select({ id: columns.id, category: columns.category })
    .from(columns)
    .where(
      or(
        eq(columns.boardId, task.boardId),
        // Pudo cambiar de tablero después.
        arrived === null ? undefined : eq(columns.id, arrived),
      ),
    );
  const fieldIds = (await fieldsOf(tx, task.projectId)).map(({ fieldId }) => fieldId);
  const values = await fieldValuesOf(tx, task.projectId, [task.taskId], fieldIds);
  return {
    boardId: task.boardId,
    columnId: task.columnId,
    ...row!,
    tagIds: new Set(tagged.map(({ tagId }) => tagId)),
    fields: new Map(fieldIds.map((id) => [id, values[task.taskId]?.[id] ?? null])),
    categories: new Map(known.map(({ id, category }) => [id, category])),
  };
}

/** Por qué no se pudo; un fallo que no es de dominio, o que se arregla repitiendo, sigue su camino. */
function failure(error: unknown): string {
  if (error instanceof NotFound) return `${error.resource}_not_found`;
  if (error instanceof Forbidden) return "forbidden";
  if (error instanceof Invalid) return error.reason;
  if (error instanceof Conflict && error.reason !== "task_changed") return error.reason;
  throw error;
}

/** ¿Le falta a quien la creó el permiso para algo de lo que hace la regla? */
async function lacksPermission(
  tx: Tx,
  actor: Actor,
  task: ResolvedTask,
  { actions }: AutomationRule,
): Promise<boolean> {
  const needed = new Set(
    actions.map(({ type }) =>
      type === "comment" || type === "notify" ? ("task.comment" as const) : ("task.write" as const),
    ),
  );
  for (const action of needed) if (!(await can(tx, actor, action, task))) return true;
  return false;
}

const SYSTEM = { userId: null, client: "system" as const };
const skipped = () => new NothingChanged<RunOutcome>({ outcome: "skipped" });

export const runAutomation = writeUseCase(
  "automations.run",
  async ({ tx, emit }, input: { automationId: string; eventId: string }): Promise<RunOutcome> => {
    const [found] = await tx
      .select({ ...storedColumns, chainId: events.chainId, chainDepth: events.chainDepth })
      .from(events)
      .where(eq(events.id, input.eventId));
    const { chainId, chainDepth, ...row } = found ?? { chainId: null, chainDepth: null };
    const event = "id" in row ? parseStored(row) : "ya no existe";
    if (typeof event === "string" || !triggers(event)) throw skipped();
    const { projectId, taskId } = event;
    const id = uuidOrNull(input.automationId);
    if (id === null || projectId === null || taskId === null) throw skipped();

    // Le tocaba a otra.
    if (event.type === "automation.due" && event.payload.automationId !== id) throw skipped();

    // Con el proyecto en `FOR SHARE`: nadie cambia la regla hasta que esto confirme.
    const task = await resolveProject(tx, projectId, "share")
      .then(() => writableTask(tx, { via: "system" }, taskId))
      .catch((error: unknown) => {
        // Ya no está, está en la papelera o su proyecto se archivó.
        const gone =
          error instanceof NotFound ||
          (error instanceof Conflict &&
            (error.reason === "task_trashed" || error.reason === "project_archived"));
        throw gone ? skipped() : error;
      });
    const [automation] = await tx
      .select(automationFields)
      .from(automations)
      // Transferida a otro proyecto después del evento: sus reglas ya no son estas.
      .where(and(eq(automations.id, id), eq(automations.projectId, task.projectId)));
    if (automation === undefined || !automation.enabled || projectId !== task.projectId) {
      throw skipped();
    }
    // El job se repitió. Con la tarea bloqueada: otra ejecución de la misma no puede estar a medias.
    const [before] = await tx
      .select({ id: automationRuns.id })
      .from(automationRuns)
      .where(and(eq(automationRuns.automationId, id), eq(automationRuns.eventId, event.id)));
    if (before !== undefined) throw skipped();
    const chain = { id: chainId ?? event.id, depth: (chainDepth ?? 0) + 1 };
    const { name, createdBy } = automation;
    const about = {
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: SYSTEM,
    };
    const ran = async <O extends Exclude<RunOutcome, { outcome: "skipped" }>>(
      result: O,
      reason: string | null,
    ): Promise<O> => {
      await tx.insert(automationRuns).values({
        automationId: id,
        eventId: event.id,
        taskId: task.taskId,
        chainId: chain.id,
        outcome: result.outcome,
        reason,
      });
      await emit({
        type: "automation.ran",
        ...about,
        payload: { title: task.title, automationId: id, name, reason },
      });
      return result;
    };

    const parsed = automationRule.safeParse(automation.rule);
    if (!parsed.success) {
      const reason = "automation_invalid";
      return ran({ outcome: "failed", reason }, reason);
    }
    const rule = parsed.data;
    if (!applies(rule, event, await factsOf(tx, task, event))) throw skipped();

    // Todas las de una cadena son de la misma tarea, bloqueada: se cuentan sin que se cuele otra.
    const [sofar] = await tx
      .select({ n: count() })
      .from(automationRuns)
      .where(and(eq(automationRuns.chainId, chain.id), ne(automationRuns.outcome, "cut")));
    if (chain.depth > CHAIN_DEPTH_MAX || sofar!.n >= CHAIN_RUNS_MAX) {
      return ran({ outcome: "cut" }, "chain_too_long");
    }

    const actor =
      createdBy === null ? null : automationActor(id, createdBy, task.workspaceId, chain);
    let reason: string | null = "forbidden";
    if (actor !== null) {
      try {
        await tx.transaction((savepoint) =>
          performAll(
            { tx: savepoint, emit: (event) => emitEvent(savepoint, event) },
            actor,
            task,
            rule.actions,
          ),
        );
        reason = null;
      } catch (error) {
        reason = failure(error);
      }
    }
    if (reason === null) return ran({ outcome: "done" }, null);
    if (actor !== null && !(await lacksPermission(tx, actor, task, rule))) {
      return ran({ outcome: "failed", reason }, reason);
    }
    await ran({ outcome: "paused" }, reason);
    // Otra ejecución a la vez pudo pausarla ya: se dice una sola vez.
    const paused = await tx
      .update(automations)
      .set({ enabled: false, paused: true })
      .where(and(eq(automations.id, id), eq(automations.enabled, true)))
      .returning({ id: automations.id });
    if (paused.length > 0) {
      await emit({
        type: "automation.paused",
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        actor: SYSTEM,
        payload: { automationId: id, name },
      });
    }
    return { outcome: "paused" };
  },
);
