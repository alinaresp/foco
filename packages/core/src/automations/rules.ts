// Guardar reglas (TRD D118): `automation.manage` (owner y admin, nunca con un token), en un proyecto sin
// archivar y con él en `FOR NO KEY UPDATE`: los cambios de reglas de un proyecto van de uno en uno y
// esperan a la que se esté ejecutando, que lo tiene en `FOR SHARE`.
import { and, eq, inArray } from "drizzle-orm";
import { type Actor, authorize, can } from "../auth/can";
import type { Tx } from "../db/client";
import { automations } from "../db/schema/automations";
import { boards, columns, tags } from "../db/schema/work";
import { Conflict, Invalid, NotFound } from "../errors";
import {
  type AutomationPlace,
  automationName,
  type AutomationRule,
  automationRule,
} from "../schemas/automation";
import { fieldValue } from "../schemas/field";
import { uuidOrNull } from "../schemas/id";
import { fieldsOf } from "../work/fields";
import { readersOf } from "../work/people";
import { requireReadCommitted, resolveProject, type ResolvedProject } from "../work/resolve";

/** Como un admin la escribe; `parseRule` decide si vale. */
export type RuleInput = unknown;

export const automationFields = {
  automationId: automations.id,
  projectId: automations.projectId,
  name: automations.name,
  rule: automations.rule,
  enabled: automations.enabled,
  paused: automations.paused,
  createdBy: automations.createdBy,
};

export async function manageRulesOf(
  tx: Tx,
  actor: Actor,
  projectId: string,
): Promise<ResolvedProject> {
  const project = await resolveProject(tx, projectId, "no key update");
  await authorize(tx, actor, "automation.manage", project);
  if (project.archived) throw new Conflict("project_archived");
  await requireReadCommitted(tx);
  return project;
}

/** La regla, con su proyecto bloqueado; la de un proyecto que el actor no ve no existe. */
export async function manageRule(tx: Tx, actor: Actor, automationId: string) {
  const id = uuidOrNull(automationId);
  if (id === null) throw new NotFound("automation");
  const one = () => tx.select(automationFields).from(automations).where(eq(automations.id, id));
  const [found] = await one();
  if (found === undefined) throw new NotFound("automation");
  const project = await manageRulesOf(tx, actor, found.projectId);
  // Pudo borrarse o cambiar mientras se esperaba el turno.
  const [automation] = await one();
  if (automation === undefined) throw new NotFound("automation");
  return { project, automation };
}

export function parseName(name: string): string {
  const parsed = automationName.safeParse(name);
  if (!parsed.success) throw new Invalid("name_invalid", ["name"]);
  return parsed.data;
}

/** Con quién y con qué actúa: los permisos que tenga ahora quien la creó. */
export const automationActor = (
  automationId: string,
  userId: string,
  workspaceId: string,
  chain?: { id: string; depth: number },
): Actor => ({
  via: "automation",
  userId,
  workspaceId,
  automationId,
  ...(chain === undefined ? {} : { chain }),
});

/** ¿Podría quien la creó hacer algo en el proyecto? Si no, no se puede activar. */
export async function creatorCanAct(
  tx: Tx,
  project: ResolvedProject,
  automation: { automationId: string; createdBy: string | null },
): Promise<boolean> {
  const { automationId, createdBy } = automation;
  if (createdBy === null) return false;
  const actor = automationActor(automationId, createdBy, project.workspaceId);
  return can(tx, actor, "project.write", project);
}

/** La regla ya validada. Todo lo que nombra es del proyecto, y los tags, de su workspace: lo de otro
 * no existe (automations.action-outside-project). */
export async function parseRule(
  tx: Tx,
  project: ResolvedProject,
  input: RuleInput,
): Promise<AutomationRule> {
  const parsed = automationRule.safeParse(input);
  if (!parsed.success) throw new Invalid("automation_invalid", ["rule"]);
  const rule = parsed.data;
  const { trigger, conditions, actions } = rule;

  const columnIds = new Set<string>();
  const at = (place: AutomationPlace | null) => {
    if (place !== null && "columnId" in place) columnIds.add(place.columnId);
  };
  const boardIds = new Set<string>();
  const tagIds = new Set<string>();
  const userIds = new Set<string>();
  if (trigger.type === "column_changed") at(trigger.to);
  for (const condition of conditions) {
    if (condition.type === "column") at(condition.in);
    if (condition.type === "board") boardIds.add(condition.boardId);
    if (condition.type === "tag") tagIds.add(condition.tagId);
  }
  for (const action of actions) {
    if (action.type === "move") at(action.to);
    if (action.type === "add_tag") tagIds.add(action.tagId);
    if (action.type === "assign" || action.type === "notify") {
      for (const userId of action.userIds) userIds.add(userId);
    }
  }

  const boardOf = new Map<string, string>();
  if (columnIds.size > 0) {
    const rows = await tx
      .select({ id: columns.id, boardId: columns.boardId })
      .from(columns)
      .innerJoin(boards, eq(boards.id, columns.boardId))
      .where(and(eq(boards.projectId, project.projectId), inArray(columns.id, [...columnIds])));
    if (rows.length !== columnIds.size) throw new NotFound("column");
    for (const { id, boardId } of rows) boardOf.set(id, boardId);
  }
  if (boardIds.size > 0) {
    const rows = await tx
      .select({ id: boards.id })
      .from(boards)
      .where(and(eq(boards.projectId, project.projectId), inArray(boards.id, [...boardIds])));
    if (rows.length !== boardIds.size) throw new NotFound("board");
  }
  // Mover no cambia de tablero: si las condiciones ya dicen en cuál está la tarea, solo a una de ese.
  const inside = new Set(
    conditions.flatMap((condition) => {
      if (condition.type === "board") return [condition.boardId];
      if (condition.type !== "column" || !("columnId" in condition.in)) return [];
      return [boardOf.get(condition.in.columnId)];
    }),
  );
  for (const action of actions) {
    if (inside.size === 0 || action.type !== "move" || !("columnId" in action.to)) continue;
    if (inside.size > 1 || !inside.has(boardOf.get(action.to.columnId))) {
      throw new Invalid("automation_invalid", ["actions"]);
    }
  }
  if (tagIds.size > 0) {
    const rows = await tx
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.workspaceId, project.workspaceId), inArray(tags.id, [...tagIds])));
    if (rows.length !== tagIds.size) throw new NotFound("tag");
  }
  if (userIds.size > 0) {
    const readers = new Set((await readersOf(tx, project)).map(({ userId }) => userId));
    if (![...userIds].every((userId) => readers.has(userId))) throw new NotFound("user");
  }

  const defs = new Map((await fieldsOf(tx, project.projectId)).map((def) => [def.fieldId, def]));
  if (trigger.type === "field_changed" && !defs.has(trigger.fieldId)) throw new NotFound("field");
  const checked = conditions.map((condition) => {
    if (condition.type !== "field") return condition;
    const field = defs.get(condition.fieldId);
    if (field === undefined) throw new NotFound("field");
    const value = fieldValue(field.type, field.options).safeParse(condition.value);
    if (!value.success) throw new Invalid("field_value_invalid", ["conditions"]);
    // Como se guarda en las tareas, para que se puedan comparar.
    return { ...condition, value: value.data };
  });
  return { ...rule, conditions: checked };
}
