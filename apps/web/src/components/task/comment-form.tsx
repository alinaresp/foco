"use client";

// Escribir un comentario, una respuesta o editar uno propio: Markdown con menciones y vista previa. Si
// no se guarda, lo escrito se queda y se dice por qué.
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { Button } from "../ui/button";
import { Markdown } from "./markdown";
import { useMarkdownLabels } from "./markdown-labels";
import { MentionArea } from "./mention-area";
import { useProblemText } from "./problems";
import { useFormEscape, useUnsaved } from "./unsaved";

/** Retiene algo a nombre de un formulario; devuelve cómo soltarlo. */
export type Keep = (formId: string) => () => void;

export function CommentForm({
  taskId,
  label,
  submitLabel,
  initial = "",
  onSave,
  onClose,
  keep,
}: {
  taskId: string;
  label: string;
  submitLabel: string;
  initial?: string;
  /** Con el texto del que se parte. `null` si se guardó; si no, la razón. */
  onSave: (bodyMd: string, from: string) => Promise<string | null>;
  /** Con él, el formulario se abre con el foco y se cierra; sin él, está siempre y se vacía al guardar. */
  onClose?: () => void;
  /** Mientras está abierto, su hilo sigue a la vista: con él se iría lo escrito. */
  keep?: Keep;
}) {
  const t = useTranslations("task");
  const problemText = useProblemText();
  const labels = useMarkdownLabels();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initial);
  // Lo guardado cuando se abrió: `initial` cambia si se edita también en otra pestaña. Avisado de eso,
  // guardar otra vez sustituye lo que haya ahora.
  const [base] = useState(initial);
  const [warned, setWarned] = useState(false);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const closes = onClose !== undefined;
  const dirty = text !== base && text.trim() !== "";
  useUnsaved(dirty);
  useEffect(() => keep?.(id), [id, keep]);
  // Escape cierra lo que no perdería nada; con algo escrito, para eso está «Cancelar».
  useFormEscape(form, () => {
    if (!dirty && !busy) onClose?.();
  });
  useEffect(() => {
    if (!closes) return;
    const element = area.current;
    element?.focus();
    element?.setSelectionRange(element.value.length, element.value.length);
  }, [closes]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (closes && text === base) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    const reason = await onSave(text, warned ? initial : base);
    setBusy(false);
    if (reason !== null) {
      if (reason === "comment_changed") setWarned(true);
      setPreview(false);
      setError(problemText(reason, t("comments.invalid")));
      area.current?.focus();
    } else if (closes) onClose();
    else {
      setText("");
      setPreview(false);
      area.current?.focus();
    }
  }

  return (
    <form ref={form} method="post" noValidate onSubmit={submit} className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <MentionArea
        taskId={taskId}
        id={id}
        area={area}
        value={text}
        readOnly={busy}
        hidden={preview}
        invalid={error !== null}
        describedBy={error === null ? undefined : `${id}-error`}
        onChange={(next) => {
          setText(next);
          setError(null);
        }}
      />
      {preview ? (
        <div className="border-border min-h-24 rounded-control border p-3">
          {text.trim() === "" ? (
            <p className="text-muted-foreground">{t("comments.nothingToPreview")}</p>
          ) : (
            <Markdown source={text} labels={labels} />
          )}
        </div>
      ) : null}
      {error === null ? null : (
        <div id={`${id}-error`}>
          <FormMessage kind="error">{error}</FormMessage>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" aria-disabled={busy}>
          {busy ? t("saving") : submitLabel}
        </Button>
        <Button
          variant="secondary"
          aria-pressed={preview}
          onClick={() => setPreview((current) => !current)}
        >
          {t("preview")}
        </Button>
        {closes ? (
          <Button
            variant="ghost"
            onClick={() => {
              if (!busy) onClose();
            }}
          >
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
