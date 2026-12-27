// Campos personalizados para los tests, insertados directamente (sin casos de uso).
import { eq } from "drizzle-orm";
import type { Db } from "../src/db/client";
import { customFieldDefs, customFieldValues } from "../src/db/schema/fields";
import { projects } from "../src/db/schema/work";
import type { FieldType, FieldValue } from "../src/schemas/field";

export async function addField(
  db: Db,
  input: { projectId: string; name?: string; type?: FieldType; options?: string[] },
): Promise<{ fieldId: string; name: string; optionIds: string[] }> {
  const [project] = await db
    .select({ workspaceId: projects.workspaceId })
    .from(projects)
    .where(eq(projects.id, input.projectId));
  const options = (input.options ?? []).map((name) => ({ optionId: crypto.randomUUID(), name }));
  const [row] = await db
    .insert(customFieldDefs)
    .values({
      workspaceId: project!.workspaceId,
      projectId: input.projectId,
      name: input.name ?? `Campo ${crypto.randomUUID().slice(0, 8)}`,
      type: input.type ?? "text",
      options,
    })
    .returning({ id: customFieldDefs.id, name: customFieldDefs.name });
  return { fieldId: row!.id, name: row!.name, optionIds: options.map(({ optionId }) => optionId) };
}

export async function addFieldValue(
  db: Db,
  input: { taskId: string; fieldId: string; value: FieldValue },
): Promise<void> {
  const [field] = await db
    .select({ workspaceId: customFieldDefs.workspaceId, type: customFieldDefs.type })
    .from(customFieldDefs)
    .where(eq(customFieldDefs.id, input.fieldId));
  await db.insert(customFieldValues).values({ ...input, ...field! });
}
