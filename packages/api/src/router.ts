// Router de Foco (TRD §6, D7): la única API de dominio para web, CLI y MCP.
import { activityRouter } from "./routers/activity";
import { attachmentsRouter } from "./routers/attachments";
import { automationsRouter } from "./routers/automations";
import { checklistsRouter } from "./routers/checklists";
import { columnsRouter } from "./routers/columns";
import { commentsRouter } from "./routers/comments";
import { dependenciesRouter } from "./routers/dependencies";
import { recurrencesRouter } from "./routers/recurrences";
import { fieldsRouter } from "./routers/fields";
import { focusRouter } from "./routers/focus";
import { grantsRouter } from "./routers/grants";
import { invitationsRouter } from "./routers/invitations";
import { notificationsRouter } from "./routers/notifications";
import { peopleRouter } from "./routers/people";
import { searchRouter } from "./routers/search";
import { sessionRouter } from "./routers/session";
import { boardsRouter, foldersRouter, projectsRouter } from "./routers/structure";
import { tagsRouter } from "./routers/tags";
import { tasksRouter } from "./routers/tasks";
import { tokensRouter } from "./routers/tokens";
import { trashRouter } from "./routers/trash";
import { workspacesRouter } from "./routers/workspaces";
import { router } from "./trpc";

export const appRouter = router({
  workspaces: workspacesRouter,
  people: peopleRouter,
  invitations: invitationsRouter,
  grants: grantsRouter,
  session: sessionRouter,
  projects: projectsRouter,
  folders: foldersRouter,
  boards: boardsRouter,
  columns: columnsRouter,
  dependencies: dependenciesRouter,
  recurrences: recurrencesRouter,
  fields: fieldsRouter,
  tags: tagsRouter,
  tasks: tasksRouter,
  tokens: tokensRouter,
  trash: trashRouter,
  checklists: checklistsRouter,
  comments: commentsRouter,
  activity: activityRouter,
  attachments: attachmentsRouter,
  automations: automationsRouter,
  focus: focusRouter,
  notifications: notificationsRouter,
  search: searchRouter,
});

export type AppRouter = typeof appRouter;
