// Punto de entrada de @foco/core.
export {
  DEV_AUTH_SECRET,
  EnvError,
  FOCO_ENVS,
  loadEnv,
  loadEnvOrExit,
  resolveFocoEnv,
} from "./env";
export type { Env, FocoEnv, Service } from "./env";
export { createLogger } from "./log";
export type { LoggerOptions, LogLevel } from "./log";
export { Conflict, Forbidden, Invalid, NotFound, RateLimited } from "./errors";
export type { DomainError } from "./errors";
export { errorDiagnostics } from "./error-diagnostics";
export { createDevMailbox, DEV_MAILBOX_LIMIT, DevMailboxInProduction } from "./dev/mailbox";
export type { DevMail, DevMailbox } from "./dev/mailbox";
export {
  AUTH_BASE_PATH,
  createAuth,
  ORGANIZATION_OPEN_ROUTES,
  RATE_LIMITS,
} from "./auth/better-auth";
export {
  type AccountSettings,
  accountSettings,
  type AccountSummary,
  accountSummary,
  type OpenSession,
} from "./auth/account";
export { activeWorkspaceOf, setActiveWorkspace } from "./auth/active-workspace";
export type { AccountMailer, Auth, AuthDeps } from "./auth/better-auth";
export { checkPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./auth/password-policy";
export type { PasswordProblem } from "./auth/password-policy";
export type { Actor } from "./auth/can";
export type { Db } from "./db/client";
export { connectDb } from "./db/connect";
export type { DbConnection } from "./db/connect";
export type { InvitationEmail } from "./invitations/message";
export { listWorkspaces } from "./usecases/workspaces/list";
export { suggestWorkspaceKey } from "./usecases/workspaces/suggest-key";
export { canCreateWorkspace } from "./usecases/workspaces/can-create";
export { resolveHome } from "./usecases/workspaces/home";
export { workspaceSettings } from "./usecases/workspaces/settings";
export { workspaceStructure } from "./usecases/workspaces/structure";
export type {
  BoardNode,
  FolderNode,
  ProjectNode,
  WorkspaceStructure,
} from "./usecases/workspaces/structure";
export type { WorkspaceSettings } from "./usecases/workspaces/settings";
export type { Home } from "./usecases/workspaces/home";
export { createWorkspace } from "./usecases/workspaces/create";
export { renameWorkspace } from "./usecases/workspaces/rename";
export { deleteWorkspace } from "./usecases/workspaces/delete";
export { transferOwnership } from "./usecases/workspaces/transfer-ownership";
export { listMembers } from "./usecases/members/list";
export type { PeopleList } from "./usecases/members/list";
export { signUpOpen } from "./usecases/accounts/sign-up-open";
export { removeMember } from "./usecases/members/remove";
export { leaveWorkspace } from "./usecases/members/leave";
export { changeMemberRole } from "./usecases/members/change-role";
export { listAccess } from "./usecases/grants/list";
export type { AccessList, AccessPerson } from "./usecases/grants/list";
export { revokeGrant } from "./usecases/grants/revoke";
export { listShared } from "./usecases/grants/shared";
export type { SharedWithMe } from "./usecases/grants/shared";
export { createInvitation } from "./usecases/invitations/create";
export { cancelInvitation } from "./usecases/invitations/cancel";
export { resendInvitation } from "./usecases/invitations/resend";
export { acceptInvitation } from "./usecases/invitations/accept";
export {
  type InvitationAccess,
  type InvitationPreview,
  previewInvitation,
} from "./usecases/invitations/preview";
export { DeliveryStopped, drainOutbox, OUTBOX_BATCH, releaseQuarantined } from "./events/outbox";
export type { StoredEvent } from "./events/outbox";
export { LISTEN_CHANNELS, listen } from "./events/listen";
export type { Listener, ListenChannel } from "./events/listen";
export { createToken, listTokens, revokeToken } from "./tokens/tokens";
export { type CurrentToken, currentToken } from "./tokens/current";
export type { TokenList, TokenSummary } from "./tokens/tokens";
export { bearerValue, verifyToken } from "./tokens/verify";
export type { VerifiedToken } from "./tokens/verify";
export { newTokenInput } from "./tokens/values";
export type { NewTokenInput, Scope } from "./tokens/values";
export { workspaceByKey } from "./workspaces/by-key";
export { purgeExpiredCredentials } from "./auth/purge";
export { liveCredentials, socketSession } from "./auth/sessions";
export { eventForScopes, eventWithin } from "./realtime/scopes";
export type { SocketSession } from "./auth/sessions";
export { accessLossAccounts, eventChannels } from "./realtime/channels";
export {
  createJobs,
  EVENT_PROCESS,
  FOCUS_COMPLETE,
  NOTIFICATION_EMAIL,
  QueueUnavailable,
} from "./jobs/queue";
export type { EventProcessData, FocusCompleteData, Jobs, JobsOptions } from "./jobs/queue";
export { checkHealth, HEALTH_TIMEOUT_MS, pingDb } from "./health";
export type { HealthReport, HealthScope } from "./health";
export { createAutomation } from "./usecases/automations/create";
export { deleteAutomation } from "./usecases/automations/delete";
export { type Automation, listAutomations } from "./usecases/automations/list";
export { type AutomationOptions, automationOptions } from "./usecases/automations/options";
export { updateAutomation } from "./usecases/automations/update";
export {
  type AutomationRun,
  type AutomationRuns,
  listAutomationRuns,
} from "./usecases/automations/runs";
export type { AutomationRule } from "./schemas/automation";
export { fireAutomation, timedAutomations } from "./automations/schedule";
export { dueAutomations } from "./usecases/automations/due";
export { runAutomation } from "./usecases/automations/run";
export { processEvent } from "./usecases/events/process";
export {
  confirmNotificationEmail,
  purgeNotificationEmails,
  releaseNotificationEmail,
  reserveNotificationEmail,
} from "./notifications/email-quota";
export { notificationEmail } from "./usecases/notifications/email";
export type { NotificationEmail } from "./usecases/notifications/email";
export { dueReminders } from "./usecases/notifications/due";
export { releaseDueNotices } from "./notifications/due-release";
export { remindDue } from "./usecases/notifications/remind";
export { listNotifications } from "./usecases/notifications/list";
export type { NotificationList } from "./usecases/notifications/list";
export { markAllNotificationsRead } from "./usecases/notifications/mark-all-read";
export { markNotificationRead } from "./usecases/notifications/mark-read";
export { notificationSettings } from "./usecases/notifications/settings";
export { unreadNotifications } from "./usecases/notifications/unread";
export { updateNotificationSettings } from "./usecases/notifications/update-settings";
export type { NotificationView } from "./notifications/views";
export { find } from "./usecases/search/find";
export type { Found, FoundComment, FoundTask } from "./usecases/search/find";
export { authorizeSubscription } from "./usecases/realtime/authorize-subscription";
export { recheckSubscriptions } from "./usecases/realtime/recheck-subscriptions";
export type { Subscription } from "./usecases/realtime/recheck-subscriptions";
export { channelPeople } from "./usecases/realtime/channel-people";
export { relatedTaskChannels } from "./usecases/realtime/related-task-channels";
export { filterRecipients } from "./usecases/realtime/filter-recipients";
export { replayEvents } from "./usecases/realtime/replay-events";
export type { Outcome } from "./realtime/outcomes";

// Trabajo (F1): estructura, columnas, tags, tareas y checklists.
export { createProject } from "./usecases/projects/create";
export { renameProject } from "./usecases/projects/rename";
export { archiveProject } from "./usecases/projects/archive";
export { unarchiveProject } from "./usecases/projects/unarchive";
export { createFolder } from "./usecases/folders/create";
export { renameFolder } from "./usecases/folders/rename";
export { deleteFolder } from "./usecases/folders/delete";
export { createBoard } from "./usecases/boards/create";
export { renameBoard } from "./usecases/boards/rename";
export { moveBoard } from "./usecases/boards/move";
export { deleteBoard } from "./usecases/boards/delete";
export { clearRecurrence } from "./usecases/recurrences/clear";
export { dueRecurrences } from "./usecases/recurrences/due";
export { runRecurrence } from "./usecases/recurrences/run";
export { setRecurrence } from "./usecases/recurrences/set";
export type { TaskRecurrence } from "./recurrences/view";
export { addDependency } from "./usecases/dependencies/add";
export { removeDependency } from "./usecases/dependencies/remove";
export { dependencyKind, type DependencyKind, type DependencyView } from "./schemas/dependency";
export type { TaskDependency } from "./work/dependencies";
export { createField } from "./usecases/fields/create";
export { deleteField } from "./usecases/fields/delete";
export { listFields, type ProjectFields } from "./usecases/fields/list";
export { setField } from "./usecases/fields/set";
export { updateField } from "./usecases/fields/update";
export { fieldType, type FieldOption, type FieldType, type FieldValue } from "./schemas/field";
export type { FieldDef, PreviousField, TaskField } from "./work/fields";
export { createColumn } from "./usecases/columns/create";
export { renameColumn } from "./usecases/columns/rename";
export { moveColumn } from "./usecases/columns/move";
export { setColumnCategory } from "./usecases/columns/set-category";
export { deleteColumn } from "./usecases/columns/delete";
export { createTag } from "./usecases/tags/create";
export { renameTag } from "./usecases/tags/rename";
export { deleteTag } from "./usecases/tags/delete";
export { tagUsage } from "./usecases/tags/usage";
export { createTask } from "./usecases/tasks/create";
export { updateTask } from "./usecases/tasks/update";
export { moveTask } from "./usecases/tasks/move";
export { transferTask } from "./usecases/tasks/transfer";
export { taskDestinations } from "./usecases/tasks/destinations";
export type { TaskDestination, TaskDestinations } from "./usecases/tasks/destinations";
export { listTrash } from "./usecases/trash/list";
export type { TrashedTask, TrashList } from "./usecases/trash/list";
export { trashTask } from "./usecases/tasks/trash";
export { restoreTask } from "./usecases/tasks/restore";
export { setAssignees } from "./usecases/tasks/set-assignees";
export { addTag } from "./usecases/tasks/add-tag";
export { removeTag } from "./usecases/tasks/remove-tag";
export { getTask } from "./usecases/tasks/get";
export type { TaskColumn, TaskDetail, TaskTag } from "./usecases/tasks/get";
export type { TaskPerson } from "./work/people";
export { taskFilters } from "./usecases/tasks/filters";
export type { TaskFilterOptions } from "./usecases/tasks/filters";
export { listTasks } from "./usecases/tasks/list";
export type { TaskList } from "./usecases/tasks/list";
export { myTasks } from "./usecases/tasks/mine";
export type { MyTask, MyTasks } from "./usecases/tasks/mine";
export type { TaskCard } from "./work/task-card";
export { createChecklist } from "./usecases/checklists/create";
export { renameChecklist } from "./usecases/checklists/rename";
export { deleteChecklist } from "./usecases/checklists/delete";
export { addChecklistItem } from "./usecases/checklists/add-item";
export { updateChecklistItem } from "./usecases/checklists/update-item";
export { deleteChecklistItem } from "./usecases/checklists/delete-item";

// Comentarios y observadores (F3).
export { createComment } from "./usecases/comments/create";
export { updateComment } from "./usecases/comments/update";
export { deleteComment } from "./usecases/comments/delete";
export { listComments } from "./usecases/comments/list";
export type {
  CommentAttachment,
  CommentList,
  CommentThread,
  TaskComment,
} from "./usecases/comments/list";
export { taskPeople } from "./usecases/tasks/people";
export { setWatching } from "./usecases/tasks/watch";

// Foco (F2).
export { focusStatus } from "./usecases/focus/status";
export { startFocus } from "./usecases/focus/start";
export { pauseFocus } from "./usecases/focus/pause";
export { resumeFocus } from "./usecases/focus/resume";
export { stopFocus } from "./usecases/focus/stop";
export { completeFocus } from "./usecases/focus/complete";
export { getFocusSettings } from "./usecases/focus/settings";
export { updateFocusSettings } from "./usecases/focus/update-settings";
export { focusStats } from "./usecases/focus/stats";
export type { FocusStats, FocusTotal } from "./usecases/focus/stats";
export { exportFocus } from "./usecases/focus/export";
export type { FocusSettings } from "./focus/settings";
export { overdueFocus } from "./usecases/focus/overdue";
export { discardFocus } from "./usecases/focus/discard";
export type { FocusSession, FocusState, FocusTask } from "./focus/state";
export {
  focusSettingsChange,
  MAX_LONG_BREAK_EVERY,
  MAX_SESSION_MINUTES,
  sessionKind,
  sessionMinutes,
} from "./focus/values";
export type { FocusSettingsChange, SessionKind } from "./focus/values";
export { MAX_ITEMS_PER_CHECKLIST } from "./work/task-limits";
export { COLUMN_CATEGORIES, columnCategory, TASK_PRIORITIES, taskPriority } from "./work/values";
export type { ColumnCategory, TaskPriority } from "./work/values";
export { DUE_GROUPS, taskListQuery, TASK_SORTS } from "./schemas/task-list";
export type { DueGroup, TaskDueGroup, TaskListQuery } from "./schemas/task-list";
export {
  createAttemptLimiter,
  createSessionLimiter,
  EMAIL_RATE_LIMIT,
  INVALID_TOKEN_RATE_LIMIT,
  PUBLIC_READ_RATE_LIMIT,
  SESSION_RATE_LIMIT,
} from "./limits/session";
export type { SessionLimiter } from "./limits/session";
export { forwardedIp } from "./limits/ip";

// Adjuntos (F3).
export { createLocalStorage } from "./attachments/storage";
export type { Storage } from "./attachments/storage";
export { uploadAttachment } from "./attachments/upload";
export type { Upload } from "./attachments/upload";
export { cleanAttachments } from "./attachments/cleanup";
export type { Cleanup } from "./attachments/cleanup";
export { removeAttachment } from "./usecases/attachments/remove";
export { getAttachment } from "./usecases/attachments/get";
export { INLINE_IMAGE_TYPES } from "./schemas/attachment";
export { workspaceActivity } from "./usecases/activity/workspace";
export { projectActivity } from "./usecases/activity/project";
export { taskActivity } from "./usecases/activity/task";
export type { Activity, ActivityEntry } from "./activity/views";
export type { ActivityField, ActivityKind } from "./activity/values";
export { purgeTask } from "./usecases/tasks/purge";
export { purgeTrash } from "./usecases/trash/purge";
export { type WatchedTask, watchedTasks } from "./usecases/tasks/watched";
