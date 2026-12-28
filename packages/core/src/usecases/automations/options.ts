// Con qué se puede escribir una regla de un proyecto: sus tableros con sus columnas, sus campos, los tags
// del workspace y las personas que pueden leer el proyecto. Es lo mismo que acepta `parseRule`.
import { asc, eq, sql } from "drizzle-orm";
import { type Actor, authorize } from "../../auth/can";
import { boards, columns, tags } from "../../db/schema/work";
import type { ColumnCategory } from "../../work/values";
import { type FieldDef, fieldsOf } from "../../work/fields";
import { readersOf, type TaskPerson } from "../../work/people";
import { resolveProject } from "../../work/resolve";
import { readUseCase } from "../define";

export interface AutomationOptions {
  boards: {
    boardId: string;
    name: string;
    columns: { columnId: string; name: string; category: ColumnCategory }[];
  }[];
  fields: FieldDef[];
  tags: { tagId: string; name: string }[];
  people: TaskPerson[];
}

export const automationOptions = readUseCase(
  "automations.options",
  async (tx, input: { actor: Actor; projectId: string }): Promise<AutomationOptions> => {
    const project = await resolveProject(tx, input.projectId);
    await authorize(tx, input.actor, "automation.manage", project);
    const boardRows = await tx
      .select({ boardId: boards.id, name: boards.name })
      .from(boards)
      .where(eq(boards.projectId, project.projectId))
      .orderBy(asc(boards.position), asc(boards.id));
    const columnRows = await tx
      .select({
        boardId: columns.boardId,
        columnId: columns.id,
        name: columns.name,
        category: sql<ColumnCategory>`${columns.category}`,
      })
      .from(columns)
      .innerJoin(boards, eq(boards.id, columns.boardId))
      .where(eq(boards.projectId, project.projectId))
      .orderBy(asc(columns.position), asc(columns.id));
    return {
      boards: boardRows.map((board) => ({
        ...board,
        columns: columnRows
          .filter(({ boardId }) => boardId === board.boardId)
          .map(({ boardId: _, ...column }) => column),
      })),
      fields: await fieldsOf(tx, project.projectId),
      tags: await tx
        .select({ tagId: tags.id, name: tags.name })
        .from(tags)
        .where(eq(tags.workspaceId, project.workspaceId))
        .orderBy(asc(sql`lower(${tags.name})`), asc(tags.id)),
      people: await readersOf(tx, project),
    };
  },
);
