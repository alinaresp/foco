// Tareas (PRD §7.6 y §8, FLUJO §6–§9): listar, Mis tareas, crear, editar, mover, transferir, papelera,
// asignados y tags. Un arrastre de la web llega aquí como ids y nada más (dnd.drag-data-not-trusted):
// la posición la calcula `core`, que vuelve a resolver y autorizar cada id; cualquier otro campo se
// rechaza por la forma estricta de la entrada.
import {
  addTag,
  createTask,
  DUE_GROUPS,
  getTask,
  listTasks,
  moveTask,
  myTasks,
  removeTag,
  purgeTask,
  restoreTask,
  setAssignees,
  setWatching,
  taskDestinations,
  taskFilters,
  taskListQuery,
  taskPeople,
  transferTask,
  trashTask,
  updateTask,
  watchedTasks,
} from "@foco/core";
import { z } from "zod";
import {
  readProcedure,
  readWriteProcedure,
  router,
  freshSessionProcedure,
  sessionProcedure,
  writeProcedure,
} from "../trpc";
import { given, id, lineInput, shortText, taskFieldsInput } from "./inputs";

const task = z.strictObject({ taskId: id });
const taskTag = task.extend({ tagId: id });

/** Rechazar el cambio, para preguntar antes, si pasa a hecha una tarea bloqueada. */
const ifBlocked = z.literal("reject").optional();

export const tasksRouter = router({
  /** Por UUID o por clave (`FOC-42`). */
  get: readProcedure
    .input(task)
    .query(({ ctx, input }) => getTask(ctx.services.db, { actor: ctx.actor, ...given(input) })),

  list: readProcedure
    .input(z.strictObject({ boardId: id, query: taskListQuery.optional() }))
    .query(({ ctx, input }) => listTasks(ctx.services.db, { actor: ctx.actor, ...given(input) })),

  /** Personas y tags por los que se puede filtrar el tablero. */
  filters: readProcedure
    .input(z.strictObject({ boardId: id }))
    .query(({ ctx, input }) => taskFilters(ctx.services.db, { actor: ctx.actor, ...given(input) })),

  /** A quién se puede asignar o mencionar en ella. */
  people: readProcedure
    .input(task)
    .query(({ ctx, input }) => taskPeople(ctx.services.db, { actor: ctx.actor, ...given(input) })),

  watch: sessionProcedure
    .input(task.extend({ watching: z.boolean() }))
    .mutation(({ ctx, input }) =>
      setWatching(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),

  watched: sessionProcedure
    .input(z.strictObject({ workspaceId: id }))
    .query(({ ctx, input: { workspaceId } }) =>
      watchedTasks(ctx.services.db, { actor: ctx.actor, workspaceId }),
    ),
  mine: readProcedure
    .input(
      z.strictObject({
        workspaceId: id,
        group: z.enum(DUE_GROUPS).optional(),
        offset: z.number().int().min(0).max(100_000).optional(),
      }),
    )
    .query(({ ctx, input }) => myTasks(ctx.services.db, { actor: ctx.actor, ...given(input) })),

  create: writeProcedure
    .input(
      taskFieldsInput.extend({
        boardId: id,
        columnId: id.nullable().optional(),
        parentId: id.nullable().optional(),
        title: lineInput,
        assigneeIds: z.array(id).max(100).optional(),
        tagIds: z.array(id).max(100).optional(),
        newTags: z.array(shortText).max(100).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      createTask(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),

  update: writeProcedure
    .input(
      task.extend({
        changes: taskFieldsInput.extend({ title: lineInput.optional() }),
        /** La descripción que vio quien la reescribe. */
        expected: taskFieldsInput.pick({ descriptionMd: true }).required().optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      updateTask(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),

  move: writeProcedure
    .input(
      task.extend({
        columnId: id,
        afterTaskId: z
          .union([id, z.literal("next")])
          .nullable()
          .optional(),
        ifBlocked,
      }),
    )
    .mutation(({ ctx, input }) => moveTask(ctx.services.db, { actor: ctx.actor, ...given(input) })),

  /** Los tableros a los que se puede transferir, con sus columnas. */
  destinations: readWriteProcedure
    .input(task)
    .query(({ ctx, input }) =>
      taskDestinations(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),

  transfer: writeProcedure
    .input(task.extend({ boardId: id, columnId: id.nullable().optional(), ifBlocked }))
    .mutation(({ ctx, input }) =>
      transferTask(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),

  trash: writeProcedure
    .input(task)
    .mutation(({ ctx, input }) =>
      trashTask(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),

  // Para siempre: solo con sesión (DP-16).
  purge: freshSessionProcedure
    .input(task.extend({ trashedAt: z.string().max(64) }))
    .mutation(({ ctx, input }) => purgeTask(ctx.services.db, { actor: ctx.actor, ...input })),
  restore: writeProcedure
    .input(task.extend({ trashedAt: z.string().max(64).optional() }))
    .mutation(({ ctx, input }) =>
      restoreTask(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),

  setAssignees: writeProcedure
    // La lista entera, o a quién añadir y a quién quitar de la que haya.
    .input(
      z.union([
        task.extend({ userIds: z.array(id).max(100) }),
        task.extend({ add: z.array(id).max(100), remove: z.array(id).max(100) }),
      ]),
    )
    .mutation(({ ctx, input }) =>
      setAssignees(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),

  addTag: writeProcedure
    .input(z.union([taskTag, z.strictObject({ taskId: id, newTag: shortText })]))
    .mutation(({ ctx, input }) => addTag(ctx.services.db, { actor: ctx.actor, ...given(input) })),

  removeTag: writeProcedure
    .input(taskTag)
    .mutation(({ ctx, input }) =>
      removeTag(ctx.services.db, { actor: ctx.actor, ...given(input) }),
    ),
});
