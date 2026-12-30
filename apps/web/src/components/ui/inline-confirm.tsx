"use client";

// La pregunta antes de quitar algo que no vuelve, en la propia lista y no en otra ventana.
import { type ReactNode, useEffect, useId, useRef } from "react";
import { useFormEscape } from "../task/unsaved";
import { Button } from "./button";

export function InlineConfirm({
  children,
  yes,
  no,
  busy,
  ready = true,
  retry,
  onYes,
  onNo,
}: {
  children: ReactNode;
  yes: string;
  no: string;
  /** Ya se está quitando: no se puede repetir ni echarse atrás. */
  busy: boolean;
  /** Falso mientras no se sabe aún qué se va a perder: todavía no se puede decir que sí. */
  ready?: boolean;
  /** No se pudo saber: en vez de quitarlo, se vuelve a preguntar. */
  retry?: { label: string; onRetry: () => void };
  onYes: () => void;
  onNo: () => void;
}) {
  const id = useId();
  const keep = useRef<HTMLButtonElement>(null);
  // El foco va a lo que no quita nada.
  useEffect(() => keep.current?.focus(), []);
  const failed = retry !== undefined;
  // El botón de quitar se cambia por el de reintentar: si tenía el foco, no se pierde.
  useEffect(() => {
    if (failed && document.activeElement === document.body) keep.current?.focus();
  }, [failed]);
  const cancel = () => {
    if (!busy) onNo();
  };
  const question = useRef<HTMLDivElement>(null);
  // Escape responde que no, sin cerrar el panel que la contiene.
  useFormEscape(question, cancel);
  return (
    <div ref={question} className="flex flex-col gap-2 pb-2">
      <p id={id} aria-live="polite" className="text-sm wrap-anywhere">
        {children}
      </p>
      <div className="flex flex-wrap gap-2">
        {retry === undefined ? (
          <Button
            key="yes"
            variant="destructive"
            aria-disabled={busy || !ready}
            onClick={() => {
              if (!busy && ready) onYes();
            }}
          >
            {yes}
          </Button>
        ) : (
          <Button
            key="retry"
            variant="secondary"
            onClick={() => {
              // Su sitio lo ocupa después el botón que borra: el foco no se queda ahí.
              keep.current?.focus();
              retry.onRetry();
            }}
          >
            {retry.label}
          </Button>
        )}
        <Button
          ref={keep}
          variant="secondary"
          aria-describedby={id}
          aria-disabled={busy}
          onClick={cancel}
        >
          {no}
        </Button>
      </div>
    </div>
  );
}
