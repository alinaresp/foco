"use client";

// Los archivos de un comentario que se está escribiendo (FLUJO §18): se suben al elegirlos, de uno en
// uno, y se publican con él. Con `XMLHttpRequest`, porque `fetch` no dice cuánto va subido.
import {
  ATTACHMENT_MAX_BYTES,
  FILE_NAME_HEADER,
  MAX_ATTACHMENTS,
} from "@foco/core/attachment-forms";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTRPC } from "../api/trpc";

export interface Upload {
  key: string;
  file: File;
  state: "waiting" | "uploading" | "done" | "failed";
  /** De 0 a 1. */
  progress: number;
  attachmentId: string | null;
  /** Por qué no se subió. */
  reason: string | null;
}

interface Sent {
  attachmentId: string | null;
  reason: string | null;
}

function send(
  taskId: string,
  file: File,
  onProgress: (part: number) => void,
): { done: Promise<Sent>; abort: () => void } {
  const request = new XMLHttpRequest();
  const done = new Promise<Sent>((resolve) => {
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    });
    request.addEventListener("loadend", () => {
      const body = request.response as {
        attachmentId?: string;
        error?: { data?: { code?: string; reason?: string } };
      } | null;
      const attachmentId = request.status === 201 ? (body?.attachmentId ?? null) : null;
      const error = body?.error?.data;
      const known = error?.reason === "attachment_interrupted" ? undefined : error?.reason;
      const reason = known ?? (error?.code === "NOT_FOUND" ? "gone" : "failed");
      resolve({ attachmentId, reason: attachmentId === null ? reason : null });
    });
    request.open("POST", `/api/attachments?task=${encodeURIComponent(taskId)}`);
    request.responseType = "json";
    request.setRequestHeader("content-type", "application/octet-stream");
    request.setRequestHeader(FILE_NAME_HEADER, encodeURIComponent(file.name.toWellFormed()));
    request.send(file);
  });
  return { done, abort: () => request.abort() };
}

const refusal = (file: File): string | null =>
  file.size > ATTACHMENT_MAX_BYTES
    ? "attachment_too_large"
    : file.size === 0
      ? "attachment_empty"
      : null;

export interface Uploads {
  list: readonly Upload[];
  /** Los que caben; `false` si alguno se quedó fuera. */
  add: (files: readonly File[]) => boolean;
  retry: (key: string) => void;
  remove: (key: string) => void;
  /** Se publicaron: ya no son de este formulario. */
  published: () => void;
  /** Se cancela el comentario: no se guarda ninguno. */
  discard: () => void;
}

export function useUploads(taskId: string): Uploads {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  /** Solo quien los sube ve en la actividad los que no ha publicado: no llega ningún aviso. */
  const refreshActivity = useCallback(
    () => void queryClient.invalidateQueries(trpc.activity.pathFilter()),
    [queryClient, trpc],
  );
  const { mutate: removeDraft } = useMutation(
    trpc.attachments.remove.mutationOptions({ onSuccess: refreshActivity }),
  );
  const [list, setList] = useState<readonly Upload[]>([]);
  const running = useRef<{ key: string; abort: () => void } | null>(null);

  const change = useCallback((key: string, changes: Partial<Upload>) => {
    setList((current) => current.map((one) => (one.key === key ? { ...one, ...changes } : one)));
  }, []);

  const next = list.find(({ state }) => state === "waiting");
  const busy = list.some(({ state }) => state === "uploading");
  useEffect(() => {
    if (busy || next === undefined || running.current !== null) return;
    const { key, file } = next;
    const { done, abort } = send(taskId, file, (progress) => change(key, { progress }));
    running.current = { key, abort };
    change(key, { state: "uploading" });
    void done.then(({ attachmentId, reason }) => {
      const wanted = running.current?.key === key;
      if (wanted) running.current = null;
      if (attachmentId !== null) refreshActivity();
      // Se quitó justo cuando acababa de subirse.
      if (!wanted && attachmentId !== null) removeDraft({ attachmentId });
      if (wanted)
        change(key, { state: attachmentId === null ? "failed" : "done", attachmentId, reason });
    });
  }, [busy, change, next, refreshActivity, removeDraft, taskId]);

  // Al irse, lo que está a medias se corta; lo subido sin publicar caduca solo.
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
    },
    [],
  );

  const drop = (upload: Upload) => {
    if (running.current?.key === upload.key) {
      const { abort } = running.current;
      running.current = null;
      abort();
    }
    if (upload.attachmentId !== null) removeDraft({ attachmentId: upload.attachmentId });
  };

  return {
    list,
    add(files) {
      const taken = files.slice(0, Math.max(0, MAX_ATTACHMENTS - list.length));
      setList((current) => [
        ...current,
        ...taken.map((file): Upload => {
          const reason = refusal(file);
          return {
            key: crypto.randomUUID(),
            file,
            state: reason === null ? "waiting" : "failed",
            progress: 0,
            attachmentId: null,
            reason,
          };
        }),
      ]);
      return taken.length === files.length;
    },
    retry: (key) => change(key, { state: "waiting", progress: 0, reason: null }),
    remove(key) {
      const upload = list.find((one) => one.key === key);
      if (upload !== undefined) drop(upload);
      setList((current) => current.filter((one) => one.key !== key));
    },
    published: () => setList([]),
    discard() {
      for (const upload of list) drop(upload);
      setList([]);
    },
  };
}
