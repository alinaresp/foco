// Ejecutar una regla por un evento (TRD D118), si es de su proyecto, está activa y se cumple. Sus
// acciones se hacen todas o ninguna, con los permisos de este momento de quien la creó. Si falla una,
// queda dicho por qué; si es porque esa persona ya no puede, la regla se pausa
// (can.automation-uses-creator-permissions).
import { and, eq } from "drizzle-orm";
import { type Actor, can } from "../../auth/can";
import { applies, type TaskFacts, triggers } from "../../automations/evaluate";
import { performAll } from "../../automations/perform";
import { automationActor, automationFields } from "../../automations/rules";
import type { Tx } from "../../db/client";
import { automations } from "../../db/schema/automations";
import { events } from "../../db/schema/events";
import { columns, tasks, taskTags } from "../../db/schema/work";
import { Conflict, Forbidden, Invalid, NotFound } from "../../errors";
import { emit as emitEvent } from "../../events/emit";
import { parseStored, storedColumns } from "../../events/outbox";
import { type AutomationRule, automationRule } from "../../schemas/automation";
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
  | { outcome: "paused" };

async function factsOf(tx: Tx, task: ResolvedTask): Promise<TaskFacts> {
  const [row] = await tx
    .select({ priority: tasks.priority })
    .from(tasks)
    .where(eq(tasks.id, task.taskId));
  const tagged = await tx
    .select({ tagId: taskTags.tagId })
    .from(taskTags)
    .where(eq(taskTags.taskId, task.taskId));
  const siblings = await tx
    .select({ id: columns.id, category: columns.category })
    .from(columns)
    .where(eq(columns.boardId, task.boardId));
  const fieldIds = (await fieldsOf(tx, task.projectId)).map(({ fieldId }) => fieldId);
  const values = await fieldValuesOf(tx, task.projectId, [task.taskId], fieldIds);
  return {
    boardId: task.boardId,
    columnId: task.columnId,
    priority: row!.priority,
    tagIds: new Set(tagged.map(({ tagId }) => tagId)),
    fields: new Map(Object.entries(values[task.taskId] ?? {})),
    categories: new Map(siblings.map(({ id, category }) => [id, category])),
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
    const [row] = await tx.select(storedColumns).from(events).where(eq(events.id, input.eventId));
    const event = row === undefined ? "ya no existe" : parseStored(row);
    if (typeof event === "string" || !triggers(event)) throw skipped();
    const { projectId, taskId } = event;
    const id = uuidOrNull(input.automationId);
    if (id === null || projectId === null || taskId === null) throw skipped();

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
    const { name, createdBy } = automation;
    const about = {
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.taskId,
      actor: SYSTEM,
    };
    const ran = (reason: string | null) =>
      emit({
        type: "automation.ran",
        ...about,
        payload: { title: task.title, automationId: id, name, reason },
      });

    const parsed = automationRule.safeParse(automation.rule);
    if (!parsed.success) {
      await ran("automation_invalid");
      return { outcome: "failed", reason: "automation_invalid" };
    }
    const rule = parsed.data;
    if (!applies(rule, event, await factsOf(tx, task))) throw skipped();

    const actor = createdBy === null ? null : automationActor(id, createdBy, task.workspaceId);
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
    await ran(reason);
    if (reason === null) return { outcome: "done" };
    if (actor !== null && !(await lacksPermission(tx, actor, task, rule))) {
      return { outcome: "failed", reason };
    }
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
