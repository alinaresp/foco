"use client";

// Escribir un comentario, una respuesta o editar uno propio: Markdown con menciones y vista previa. Si
// no se guarda, lo escrito se queda y se dice por qué.
import { Paperclip } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { Button } from "../ui/button";
import { UploadList } from "./attachments";
import { Markdown } from "./markdown";
import { useMarkdownLabels } from "./markdown-labels";
import { MentionArea } from "./mention-area";
import { useProblemText } from "./problems";
import { useFormEscape, useUnsaved } from "./unsaved";
import { useUploads } from "./use-uploads";

/** Retiene algo a nombre de un formulario; devuelve cómo soltarlo. */
export type Keep = (formId: string) => () => void;

export function CommentForm({
  taskId,
  label,
  submitLabel,
  initial = "",
  canAttach = false,
  onSave,
  onClose,
  keep,
}: {
  taskId: string;
  label: string;
  submitLabel: string;
  initial?: string;
  /** Con lo que lleva: el texto del que se parte y los archivos ya subidos. `null` si se guardó; si no, la
   * razón. */
  onSave: (
    bodyMd: string,
    more: { from: string; attachmentIds: string[] },
  ) => Promise<string | null>;
  /** Con él se pueden adjuntar archivos. */
  canAttach?: boolean;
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
  // guardar otra vez sustituye lo que se enseñó con el aviso, y no otro cambio posterior.
  const [base, setBase] = useState(initial);
  const [warned, setWarned] = useState(false);
  if (warned && initial !== base && initial !== "") {
    setWarned(false);
    setBase(initial);
  }
  const uploads = useUploads(taskId);
  const picker = useRef<HTMLInputElement>(null);
  const attach = useRef<HTMLButtonElement>(null);
  const attached = uploads.list.length > 0;
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const closes = onClose !== undefined;
  // Con lo que había al abrirlo: tras un aviso, lo escrito sigue sin guardar.
  const [opened] = useState(initial);
  const dirty = (text !== opened && text.trim() !== "") || attached;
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
    if (closes && text === opened && base === opened && !attached) {
      onClose();
      return;
    }
    if (uploads.list.some(({ state }) => state !== "done")) {
      const failed = uploads.list.some(({ state }) => state === "failed");
      setError(t(failed ? "attachments.someFailed" : "attachments.stillUploading"));
      return;
    }
    setBusy(true);
    setError(null);
    const attachmentIds = uploads.list.flatMap(({ attachmentId }) => attachmentId ?? []);
    const reason = await onSave(text, { from: base, attachmentIds });
    setBusy(false);
    if (reason !== null) {
      if (reason === "comment_changed") setWarned(true);
      setPreview(false);
      setError(problemText(reason, t("comments.invalid")));
      area.current?.focus();
      return;
    }
    uploads.published();
    if (closes) onClose();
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
      {base === opened ? null : (
        <div className="border-border flex flex-col gap-1 rounded-control border p-3">
          <p className="text-muted-foreground text-sm">{t("comments.savedNow")}</p>
          <Markdown source={base} labels={labels} />
        </div>
      )}
      <UploadList
        uploads={uploads}
        locked={busy}
        onRemoved={() => {
          setError(null);
          // Su botón ya no está.
          attach.current?.focus();
        }}
      />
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
        {canAttach ? (
          <>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const fits = uploads.add([...(event.target.files ?? [])]);
                setError(fits ? null : t("attachments.tooMany"));
                // Para poder volver a elegir el mismo.
                event.target.value = "";
              }}
            />
            <Button
              ref={attach}
              variant="secondary"
              aria-disabled={busy}
              onClick={() => {
                if (!busy) picker.current?.click();
              }}
            >
              <Paperclip aria-hidden className="size-5" />
              {t("attachments.add")}
            </Button>
          </>
        ) : null}
        {closes ? (
          <Button
            variant="ghost"
            onClick={() => {
              if (busy) return;
              uploads.discard();
              onClose();
            }}
          >
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
