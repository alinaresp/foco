"use client";

// Los archivos de un comentario (FLUJO §18): los que se están subiendo con el que se escribe y los de
// uno publicado. Solo los mapas de bits se ven aquí; los demás se descargan.
import { INLINE_IMAGE_TYPES } from "@foco/core/attachment-forms";
import type { CommentAttachment } from "@foco/core";
import { File as FileIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "../ui/button";
import { useProblemText } from "./problems";
import type { Uploads } from "./use-uploads";

const KB = 1024;

/** Cuánto ocupa, en la unidad que se lee mejor. */
function Size({ bytes }: { bytes: number }) {
  const format = useFormatter();
  const large = bytes >= KB * KB;
  return (
    <span className="text-muted-foreground text-sm tabular-nums" data-user-content>
      {format.number(Math.max(large ? bytes / KB / KB : Math.ceil(bytes / KB), 0.1), {
        style: "unit",
        unit: large ? "megabyte" : "kilobyte",
        unitDisplay: "short",
        maximumFractionDigits: 1,
      })}
    </span>
  );
}

export function UploadList({
  uploads,
  locked,
  onRemoved,
}: {
  uploads: Uploads;
  locked: boolean;
  onRemoved: () => void;
}) {
  const t = useTranslations("task.attachments");
  const problemText = useProblemText();
  if (uploads.list.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2" aria-label={t("pending")}>
      {uploads.list.map(({ key, file, state, progress, reason }) => (
        <li
          key={key}
          className="border-border flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control border px-3 py-1"
        >
          <span className="min-w-0 flex-1 basis-40 wrap-anywhere" dir="auto" data-user-content>
            {file.name}
          </span>
          <Size bytes={file.size} />
          {state === "waiting" || state === "uploading" ? (
            <progress
              className="accent-primary h-2 w-28"
              aria-label={t("progress", { name: file.name })}
              value={progress}
              max={1}
            />
          ) : null}
          {state === "done" ? (
            <span className="text-muted-foreground text-sm">{t("done")}</span>
          ) : null}
          {state === "failed" && reason === "failed" ? (
            <Button
              variant="ghost"
              aria-label={t("retryOne", { name: file.name })}
              onClick={() => uploads.retry(key)}
            >
              {t("retry")}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            aria-label={t("removeOne", { name: file.name })}
            aria-disabled={locked}
            onClick={() => {
              if (locked) return;
              uploads.remove(key);
              onRemoved();
            }}
          >
            {t("remove")}
          </Button>
          {state === "failed" ? (
            <p role="alert" className="text-destructive w-full text-sm">
              {reason === null || reason === "failed" ? t("failed") : problemText(reason)}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function AttachmentList({ attachments }: { attachments: readonly CommentAttachment[] }) {
  const t = useTranslations("task.attachments");
  if (attachments.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={t("title")}>
      {attachments.map(({ attachmentId, name, contentType, sizeBytes }) => {
        const url = `/api/attachments/${attachmentId}`;
        const image = INLINE_IMAGE_TYPES.has(contentType);
        return (
          <li key={attachmentId} className="max-w-full">
            <a
              href={url}
              {...(image ? { target: "_blank", rel: "noopener" } : { download: name })}
              className="border-border hover:bg-muted flex min-h-11 max-w-full items-center gap-2 overflow-hidden rounded-control border px-3 py-2"
            >
              {image ? (
                // eslint-disable-next-line @next/next/no-img-element -- la ruta pide la sesión
                <img
                  src={url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="bg-muted size-16 shrink-0 rounded-control object-cover"
                />
              ) : (
                <FileIcon aria-hidden className="size-5 shrink-0" />
              )}
              <span className="flex min-w-0 flex-col">
                <span className="text-link wrap-anywhere" dir="auto" data-user-content>
                  {name}
                </span>
                <Size bytes={sizeBytes} />
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
