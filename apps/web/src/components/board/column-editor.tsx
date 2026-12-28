"use client";

// El formulario abierto en una columna del tablero: tarea nueva, nombre, categoría, borrar, o una
// columna nueva. Lo escrito vive aquí, para que cada tecla no repinte el tablero.
import { useTranslations } from "next-intl";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { Button } from "../ui/button";
import { TextField } from "../ui/text-field";
import type { BoardIds } from "./board-ids";
import type { Category, Column, ColumnEditorState, Editing } from "./use-column-editor";

const CATEGORIES: readonly Category[] = ["not_started", "active", "done", "closed"];
const selectClass = "border-input bg-card min-h-12 rounded-control border px-3";

/** Con `key={editor.opened}`: cada vez que se abre empieza de cero. */
export function ColumnEditor({
  editing,
  allowed,
  editor,
  columns,
  ids,
}: {
  editing: Editing;
  /** Si los permisos cambian con él abierto (proyecto archivado), deja de verse; si vuelven, sigue con
   * lo escrito. */
  allowed: boolean;
  editor: ColumnEditorState;
  columns: readonly Column[];
  ids: BoardIds;
}) {
  const t = useTranslations("board");
  const { kind } = editing;
  const columnId = editing.kind === "new-column" ? null : editing.columnId;
  const column = columns.find((other) => other.id === columnId);
  const others = columns.filter((other) => other.id !== columnId);
  const [text, setText] = useState(kind === "rename" ? (column?.name ?? "") : "");
  const [category, setCategory] = useState<Category>(
    kind === "category" && column !== undefined ? (column.category as Category) : "not_started",
  );
  const [target, setTarget] = useState(others[0]?.id ?? "");
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("input, select, button")?.focus();
  }, []);

  const { busy, problem, close } = editor;
  const id = ids.field(kind, columnId);
  const errorText = problem === null ? null : t(problem);
  const ofField = problem === "titleInvalid" || problem === "nameInvalid";
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape") close();
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const saved = await editor.submit({ text, category, target });
    // Se vacía solo si nadie ha escrito otra cosa entretanto.
    if (saved && kind === "task") setText((current) => (current === text ? "" : current));
  }

  if (!allowed) return null;
  return (
    <form
      ref={form}
      method="post"
      noValidate
      onSubmit={(event) => void submit(event)}
      className="bg-card flex flex-col gap-2 rounded-surface border border-border p-3"
    >
      {kind === "task" || kind === "rename" || kind === "new-column" ? (
        <TextField
          id={id}
          label={kind === "task" ? t("taskTitle") : t("columnName")}
          autoComplete="off"
          value={text}
          onKeyDown={escape}
          onChange={(event) => {
            setText(event.target.value);
            editor.clearProblem();
          }}
          error={ofField ? (errorText ?? undefined) : undefined}
        />
      ) : null}
      {kind === "category" || kind === "new-column" ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-categoria`} className="text-sm font-semibold">
            {t("columnCategory")}
          </label>
          <select
            id={`${id}-categoria`}
            value={category}
            onChange={(event) => setCategory(event.target.value as Category)}
            onKeyDown={escape}
            className={selectClass}
          >
            {CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {t(`category.${value}`)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {kind === "delete" && column !== undefined ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm">{t("deleteColumnIntro", { column: column.name })}</p>
          {others.length > 0 ? (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-destino`} className="text-sm font-semibold">
                {t("deleteColumnTarget")}
              </label>
              <select
                id={`${id}-destino`}
                value={target}
                onChange={(event) => setTarget(event.target.value)}
                onKeyDown={escape}
                className={selectClass}
              >
                {others.map((other) => (
                  <option key={other.id} value={other.id} data-user-content>
                    {other.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      ) : null}
      {errorText !== null && !ofField ? <FormMessage kind="error">{errorText}</FormMessage> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant={kind === "delete" ? "destructive" : "primary"}
          disabled={busy}
        >
          {busy
            ? t("working")
            : kind === "delete"
              ? t("deleteColumn")
              : kind === "task" || kind === "new-column"
                ? t("create")
                : t("save")}
        </Button>
        <Button variant="ghost" onClick={close}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
