"use client";

// Crear tareas y gestionar columnas desde el tablero: qué formulario está abierto, la llamada al
// servidor y a dónde vuelve el foco. Los campos son de column-editor.tsx.
import type { TaskList } from "@foco/core";
import { type QueryKey, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiError } from "../api/errors";
import { useTRPC } from "../api/trpc";
import type { BoardIds } from "./board-ids";

export type Column = TaskList["columns"][number];
export type Category = "not_started" | "active" | "done" | "closed";

export type Editing =
  { kind: "task" | "rename" | "category" | "delete"; columnId: string } | { kind: "new-column" };

export interface ColumnValues {
  text: string;
  category: Category;
  /** A qué columna van las tareas de la que se borra; vacío, a ninguna. */
  target: string;
}

/** La razón de `core` → su texto en `board`. */
const PROBLEMS = {
  task_invalid: "titleInvalid",
  name_invalid: "nameInvalid",
  last_column: "lastColumn",
  project_archived: "archived",
} as const;
export type Problem = (typeof PROBLEMS)[keyof typeof PROBLEMS] | "failed";

export function useColumnEditor({
  boardId,
  columns,
  queryKey,
  ids,
}: {
  boardId: string;
  columns: readonly Column[];
  queryKey: QueryKey;
  ids: BoardIds;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const createTask = useMutation(trpc.tasks.create.mutationOptions());
  const createColumn = useMutation(trpc.columns.create.mutationOptions());
  const renameColumn = useMutation(trpc.columns.rename.mutationOptions());
  const moveColumn = useMutation(trpc.columns.move.mutationOptions());
  const setCategory = useMutation(trpc.columns.setCategory.mutationOptions());
  const deleteColumn = useMutation(trpc.columns.delete.mutationOptions());
  const busy = [createTask, createColumn, renameColumn, moveColumn, setCategory, deleteColumn].some(
    (mutation) => mutation.isPending,
  );

  const [editing, setEditing] = useState<Editing | null>(null);
  /** Distinto cada vez que se abre: el formulario empieza de cero. */
  const [opened, setOpened] = useState(0);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** El botón que abrió el editor: al cerrarlo, el foco vuelve allí. */
  const returnTo = useRef<string | null>(null);
  useEffect(() => {
    if (editing !== null || returnTo.current === null) return;
    document.getElementById(returnTo.current)?.focus();
    returnTo.current = null;
  }, [editing]);

  /** `false` mientras se guarda: su resultado cerraría o vaciaría el nuevo. */
  function open(next: Editing): boolean {
    if (busy) return false;
    setEditing(next);
    setOpened((times) => times + 1);
    setProblem(null);
    return true;
  }

  function close() {
    if (editing !== null) {
      returnTo.current =
        editing.kind === "new-column"
          ? ids.newColumn
          : editing.kind === "task"
            ? ids.newTask(editing.columnId)
            : ids.columnMenu(editing.columnId);
    }
    setEditing(null);
  }

  /** `true` si se guardó. */
  async function run(action: () => Promise<unknown>, keepOpen = false): Promise<boolean> {
    setProblem(null);
    try {
      await action();
    } catch (error) {
      const reason = apiError(error).reason;
      setProblem(
        reason !== undefined && Object.hasOwn(PROBLEMS, reason)
          ? PROBLEMS[reason as keyof typeof PROBLEMS]
          : "failed",
      );
      return false;
    }
    if (!keepOpen) close();
    void queryClient.invalidateQueries({ queryKey });
    return true;
  }

  async function submit({ text, category, target }: ColumnValues): Promise<boolean> {
    if (editing === null) return false;
    if (editing.kind === "new-column") {
      return run(() => createColumn.mutateAsync({ boardId, name: text, category }));
    }
    const { kind, columnId } = editing;
    switch (kind) {
      case "task":
        // Enter crea y el campo queda listo para la siguiente.
        return run(() => createTask.mutateAsync({ boardId, columnId, title: text }), true);
      case "rename":
        return run(() => renameColumn.mutateAsync({ columnId, name: text }));
      case "category":
        return run(() => setCategory.mutateAsync({ columnId, category }));
      case "delete":
        return run(() =>
          deleteColumn.mutateAsync({ columnId, targetColumnId: target === "" ? null : target }),
        );
    }
  }

  function move(columnId: string, direction: -1 | 1) {
    const index = columns.findIndex((column) => column.id === columnId);
    // Tras la columna anterior a su nuevo sitio; `null`, la primera.
    const after = columns[direction === -1 ? index - 2 : index + 1]?.id ?? null;
    if (direction === 1 && after === null) return;
    // El elemento del menú desaparece: el foco vuelve al botón de acciones de la columna.
    document.getElementById(ids.columnMenu(columnId))?.focus();
    void run(() => moveColumn.mutateAsync({ columnId, afterColumnId: after }));
  }

  const clearProblem = useCallback(() => setProblem(null), []);
  return { editing, opened, busy, problem, open, close, submit, move, clearProblem };
}

export type ColumnEditorState = ReturnType<typeof useColumnEditor>;
