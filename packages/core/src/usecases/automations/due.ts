// Las reglas activas a las que puede disparar un evento, de la más antigua a la más nueva. Lo pide el
// worker, sin nadie detrás; si de verdad toca lo decide cada ejecución, con la tarea bloqueada.
import { and, asc, eq, sql } from "drizzle-orm";
import { arrivedAt, triggers } from "../../automations/evaluate";
import { automations } from "../../db/schema/automations";
import { events } from "../../db/schema/events";
import { parseStored, storedColumns } from "../../events/outbox";
import type { AutomationTrigger } from "../../schemas/automation";
import { readUseCase } from "../define";

const TRIGGER_OF: Partial<Record<string, AutomationTrigger["type"]>> = {
  "task.created": "task_created",
  "task.moved": "column_changed",
  "task.transferred": "column_changed",
  "task.field_changed": "field_changed",
};

export const dueAutomations = readUseCase(
  "automations.due",
  async (tx, input: { eventId: string }): Promise<string[]> => {
    const [row] = await tx.select(storedColumns).from(events).where(eq(events.id, input.eventId));
    const event = row === undefined ? null : parseStored(row);
    if (event === null || typeof event === "string" || !triggers(event)) return [];
    if (event.type === "automation.due") return [event.payload.automationId];
    const trigger = TRIGGER_OF[event.type];
    if (event.projectId === null || trigger === undefined) return [];
    // Recolocarla en su columna no es cambiar de columna.
    if (trigger === "column_changed" && arrivedAt(event) === null) return [];
    const rows = await tx
      .select({ id: automations.id })
      .from(automations)
      .where(
        and(
          eq(automations.projectId, event.projectId),
          eq(automations.enabled, true),
          sql`${automations.rule}->'trigger'->>'type' = ${trigger}`,
        ),
      )
      .orderBy(asc(automations.id));
    return rows.map(({ id }) => id);
  },
);
