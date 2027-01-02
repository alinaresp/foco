// Iniciar una sesión de foco (con o sin tarea) o un descanso (PRD §10). Una sola activa por cuenta:
// el índice único de la base decide entre dos inicios a la vez (adv.pomodoro.concurrent-start).
// Ligarla a una tarea exige `task.focus` (DP-32); una sin acceso no existe.
import { type Actor, onlyWorkspaceOf } from "../../auth/can";
import { Conflict, Forbidden, Invalid } from "../../errors";
import { eventActor } from "../../events/actor";
import { stepAfter } from "../../focus/cycle";
import { finishedAt } from "../../focus/elapsed";
import {
  activeSession,
  closeSession,
  focusAccount,
  focusElsewhere,
  lastInCycle,
  nowAfter,
  openSession,
  serverNow,
  takeFocusTurn,
} from "../../focus/session";
import { focusSettings } from "../../focus/settings";
import { type FocusState, focusState } from "../../focus/state";
import { taskToFocus } from "../../focus/task";
import { sessionMinutes, type SessionKind } from "../../focus/values";
import { writeUseCase } from "../define";

export const startFocus = writeUseCase(
  "focus.start",
  async (
    ctx,
    input: {
      actor: Actor;
      kind: SessionKind;
      /** UUID o clave; solo en un foco. */
      taskId?: string;
      /** Por defecto, los de los ajustes para lo que toca del ciclo. */
      minutes?: number;
    },
  ): Promise<FocusState> => {
    const { tx } = ctx;
    const { actor, kind } = input;
    if (input.minutes !== undefined && !sessionMinutes.safeParse(input.minutes).success) {
      throw new Invalid("minutes_invalid", ["minutes"]);
    }
    if (kind === "break" && input.taskId !== undefined) {
      throw new Invalid("break_with_task", ["taskId"]);
    }
    const userId = await focusAccount(tx, actor);
    // Se dice antes de buscarla: la respuesta es la misma exista o no.
    if (input.taskId !== undefined && actor.via === "token" && !actor.scopes.includes("read")) {
      throw new Forbidden("task", "task.read");
    }
    const seen = await takeFocusTurn(tx, userId);
    if (seen !== null && finishedAt(seen, await nowAfter(tx, seen)) === null) {
      throw new Conflict("focus_active");
    }
    // La tarea, antes que la sesión: eliminarla para siempre la bloquea y luego la quita de sus sesiones.
    const task = input.taskId === undefined ? null : await taskToFocus(tx, actor, input.taskId);
    const active = await activeSession(tx, { userId }, { lock: true });
    if (active !== null) {
      const now = await nowAfter(tx, active);
      const finished = finishedAt(active, now);
      // La de otro workspace, a un token limitado, tampoco se la deja cerrar: lo hará el worker.
      if (finished === null || focusElsewhere(actor, active)) throw new Conflict("focus_active");
      // Llegó a cero y el worker aún no la ha cerrado: se cierra aquí, en su instante.
      await closeSession(ctx, active, "completed", finished, { userId, client: "system" });
    }

    const now = await serverNow(tx);
    const step = stepAfter(
      await lastInCycle(tx, userId, now),
      kind,
      await focusSettings(tx, userId),
    );
    const opened = await openSession(ctx, {
      userId,
      kind,
      cycleIndex: step.cycleIndex,
      minutes: input.minutes ?? step.minutes,
      task,
      within: onlyWorkspaceOf(actor),
      at: now,
      actor: eventActor(actor),
    });
    if (opened === null) throw new Conflict("focus_active");
    return focusState(tx, actor);
  },
);
