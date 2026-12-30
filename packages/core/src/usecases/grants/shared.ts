// «Compartido conmigo» (FLUJO §16): los proyectos y las tareas que alguien tiene por un grant, de todos
// los workspaces donde es guest. Solo la persona, con su sesión. Una tarea en la papelera no sale
// (trash.hidden-everywhere); su nivel es el mayor de los que le llegan, como decide `can()`.
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../auth/can";
import { type GrantLevel, LEVEL_RANK } from "../../auth/roles";
import { member, organization } from "../../db/schema/auth";
import { grants } from "../../db/schema/grants";
import { boards, projects, tasks } from "../../db/schema/work";
import { Forbidden } from "../../errors";
import { readUseCase } from "../define";

interface Shared {
  /** Lo que puede hacer allí; con el proyecto archivado, solo leer. */
  level: GrantLevel;
  archived: boolean;
  workspace: string;
}

export interface SharedWithMe {
  projects: (Shared & { projectId: string; name: string; slug: string; workspaceSlug: string })[];
  tasks: (Shared & { taskId: string; key: string; title: string })[];
  /** Donde es guest, también si ya no se le comparte nada: de ahí puede salir. */
  workspaces: { workspaceId: string; name: string; key: string }[];
}

export const listShared = readUseCase(
  "grants.shared",
  async (tx, input: { actor: Actor }): Promise<SharedWithMe> => {
    const { actor } = input;
    if (actor.via !== "session") throw new Forbidden("account", "workspace.read");
    // Los grants solo cuentan mientras sea guest de ese workspace, igual que en `can()`.
    const own = and(eq(grants.userId, actor.userId), eq(member.role, "guest"));
    const membership = and(
      eq(member.organizationId, grants.workspaceId),
      eq(member.userId, grants.userId),
    );
    const common = {
      resourceId: grants.resourceId,
      level: sql<GrantLevel>`${grants.level}`,
      archived: sql<boolean>`${projects.archivedAt} IS NOT NULL`,
      workspace: organization.name,
    };
    const projectRows = await tx
      .select({
        ...common,
        name: projects.name,
        slug: projects.slug,
        workspaceSlug: organization.slug,
      })
      .from(grants)
      .innerJoin(member, membership)
      .innerJoin(organization, eq(organization.id, grants.workspaceId))
      .innerJoin(
        projects,
        and(eq(projects.id, grants.resourceId), eq(projects.workspaceId, grants.workspaceId)),
      )
      .where(and(own, eq(grants.resourceType, "project")))
      .orderBy(sql`lower(${projects.name})`, asc(projects.id));
    const taskRows = await tx
      .select({
        ...common,
        key: sql<string>`${organization.key} || '-' || ${tasks.number}`,
        title: tasks.title,
        parentId: tasks.parentId,
        projectId: boards.projectId,
      })
      .from(grants)
      .innerJoin(member, membership)
      .innerJoin(organization, eq(organization.id, grants.workspaceId))
      .innerJoin(
        tasks,
        and(eq(tasks.id, grants.resourceId), eq(tasks.workspaceId, grants.workspaceId)),
      )
      .innerJoin(boards, eq(boards.id, tasks.boardId))
      .innerJoin(projects, eq(projects.id, boards.projectId))
      .where(and(own, eq(grants.resourceType, "task"), isNull(tasks.deletedAt)))
      .orderBy(asc(organization.name), asc(tasks.number));
    const workspaces = await tx
      .select({
        workspaceId: organization.id,
        name: organization.name,
        key: organization.key,
      })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(and(eq(member.userId, actor.userId), eq(member.role, "guest")))
      .orderBy(sql`lower(${organization.name})`, asc(organization.id));
    // Por tipo: un proyecto y una tarea podrían tener el mismo id.
    const byId = (rows: readonly { resourceId: string; level: GrantLevel }[]) =>
      new Map(rows.map((row) => [row.resourceId, row.level]));
    const [onProjects, onTasks] = [byId(projectRows), byId(taskRows)];
    return {
      workspaces,
      projects: projectRows.map(({ resourceId, ...row }) => ({ projectId: resourceId, ...row })),
      tasks: taskRows.map(({ resourceId, parentId, projectId, level, ...row }) => ({
        taskId: resourceId,
        ...row,
        level: highest(level, onProjects.get(projectId), onTasks.get(parentId ?? "")),
      })),
    };
  },
);

const highest = (own: GrantLevel, ...others: (GrantLevel | undefined)[]): GrantLevel =>
  others.reduce<GrantLevel>(
    (best, level) => (level !== undefined && LEVEL_RANK[level] > LEVEL_RANK[best] ? level : best),
    own,
  );
