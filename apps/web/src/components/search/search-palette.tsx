"use client";

// La paleta (FLUJO §20): se abre con `Ctrl+K` (`⌘K` en un Mac) desde cualquier pantalla de la app, o con
// los botones «Buscar» del marco.
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useId, useLayoutEffect, useState } from "react";
import { useEscape } from "../shell/use-escape";
import { closeModal } from "../ui/exit";
import { sheetClass, useModal } from "../ui/use-modal";
import { ownEnter, SearchMenu, type SearchScope } from "./search-menu";
import { useGo } from "./use-go";

const KEEP_BELOW = () => {};
type Listener = () => void;
const listeners = new Set<Listener>();

export function openSearch(): void {
  for (const listener of listeners) listener();
}

export function SearchPalette({ scope }: { scope: SearchScope }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { go, link } = useGo();
  // Antes de pintar: cada página tiene su marco y su paleta, y entre quitar una y escuchar la otra se
  // perdería el atajo.
  useLayoutEffect(() => {
    const show = () => {
      // Sobre el panel de una tarea sí; sobre otro diálogo, que espera una respuesta, no.
      if (document.querySelector("dialog[open]:not([data-panel])") === null) setOpen(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || event.ctrlKey === event.metaKey) return;
      if (event.altKey || event.shiftKey || event.isComposing) return;
      // En algunos navegadores lleva a su barra de direcciones.
      event.preventDefault();
      if (event.repeat) return;
      const opened = document.querySelector<HTMLDialogElement>("dialog[data-search][open]");
      if (opened === null) show();
      else closeModal(opened);
    };
    listeners.add(show);
    document.addEventListener("keydown", onKey);
    return () => {
      listeners.delete(show);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <>
      {link}
      {open ? <Palette scope={scope} go={go} onClose={close} /> : null}
    </>
  );
}

function Palette({
  scope,
  go,
  onClose,
}: {
  scope: SearchScope;
  go: (href: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("search");
  const id = useId();
  const dialog = useModal(onClose, "input");
  // Escape la cierra el navegador; aquí solo se evita que cierre también lo de debajo.
  useEscape(id, KEEP_BELOW);
  const close = () => closeModal(dialog.current);
  return (
    <dialog ref={dialog} data-search="" aria-label={t("title")} className={sheetClass}>
      <SearchMenu
        scope={scope}
        go={go}
        onChosen={close}
        // El alto no cambia con lo que se encuentra: el diálogo no salta al escribir.
        listClass="h-[min(50dvh,26rem)] overflow-y-auto"
        aside={
          <button
            type="button"
            aria-label={t("close")}
            title={t("close")}
            onKeyDown={ownEnter}
            onClick={close}
            className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-11 shrink-0 items-center justify-center rounded-control"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        }
      />
    </dialog>
  );
}
