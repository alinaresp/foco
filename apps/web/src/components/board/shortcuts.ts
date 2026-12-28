"use client";

// Atajos de teclado del tablero (DESIGN-SYSTEM §7, WCAG 2.1.4). Los de una tecla se desactivan y
// se reasignan en /ajustes/atajos; los de modificador están siempre activos. Las preferencias son
// del dispositivo (localStorage): dependen de su teclado y no hay nada que proteger en ellas (D55).
import { useSyncExternalStore } from "react";

export interface ShortcutPrefs {
  /** Atajos de una sola tecla activos. */
  singleKey: boolean;
  /** Tecla de «Mover a»: una letra o un dígito, en minúscula. */
  moveKey: string;
  /** Tecla que abre la tarea para editarla; distinta de la anterior. */
  editKey: string;
  /** Tecla que envía a la papelera; vacía, `Supr`. */
  trashKey: string;
}

export const DEFAULT_SHORTCUTS: ShortcutPrefs = {
  singleKey: true,
  moveKey: "m",
  editKey: "e",
  trashKey: "",
};

const STORAGE_KEY = "foco.atajos";
const CHANGED = "foco:atajos";

/** Una letra (sin acentos) o un dígito: lo que se puede pulsar sin modificador en cualquier teclado. */
export function validKey(key: string): boolean {
  return /^[a-z0-9]$/.test(key);
}

function parse(raw: string | null): ShortcutPrefs {
  if (raw === null) return DEFAULT_SHORTCUTS;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return DEFAULT_SHORTCUTS;
    const { singleKey, moveKey, editKey, trashKey } = value as Record<string, unknown>;
    const move =
      typeof moveKey === "string" && validKey(moveKey) ? moveKey : DEFAULT_SHORTCUTS.moveKey;
    const edit =
      typeof editKey === "string" && validKey(editKey) ? editKey : DEFAULT_SHORTCUTS.editKey;
    // Lo guardado antes de existir `editKey` puede usar ya su tecla para mover: esa manda.
    const editOrOther = edit !== move ? edit : move === "e" ? "m" : "e";
    return {
      singleKey: typeof singleKey === "boolean" ? singleKey : DEFAULT_SHORTCUTS.singleKey,
      moveKey: move,
      editKey: editOrOther,
      trashKey:
        typeof trashKey === "string" &&
        validKey(trashKey) &&
        trashKey !== move &&
        trashKey !== editOrOther
          ? trashKey
          : "",
    };
  } catch {
    return DEFAULT_SHORTCUTS;
  }
}

let cached: { raw: string | null; prefs: ShortcutPrefs } | null = null;

function snapshot(): ShortcutPrefs {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // Almacenamiento bloqueado: valen los de serie.
  }
  if (cached === null || cached.raw !== raw) cached = { raw, prefs: parse(raw) };
  return cached.prefs;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

export function useShortcutPrefs(): ShortcutPrefs {
  return useSyncExternalStore(subscribe, snapshot, () => DEFAULT_SHORTCUTS);
}

/** `false` si el navegador no deja guardar (almacenamiento bloqueado o lleno). */
export function saveShortcutPrefs(prefs: ShortcutPrefs): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(CHANGED));
  return true;
}

/** Un dígito puede necesitar Mayús (AZERTY); una letra con Mayús no es el atajo. */
const shiftFits = (event: KeyboardEvent, key: string) => !event.shiftKey || /^[0-9]$/.test(key);

/** Si es el atajo de una tecla `key`, y están activos. */
export function matchesKey(event: KeyboardEvent, key: string, prefs: ShortcutPrefs): boolean {
  return (
    prefs.singleKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    event.key.toLowerCase() === key &&
    shiftFits(event, key)
  );
}

/** Si la tecla envía a la papelera. Mantenida pulsada no cuenta: se llevaría una tarea tras otra. */
export function isTrashKey(event: KeyboardEvent, prefs: ShortcutPrefs): boolean {
  if (event.repeat) return false;
  if (prefs.trashKey === "") return !event.shiftKey && matchesKey(event, "delete", prefs);
  return matchesKey(event, prefs.trashKey, prefs);
}

/** Un evento de teclado que nace en un campo de texto, un select o un diálogo no es un atajo. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest("input, textarea, select, dialog, [contenteditable='true']") !== null
  );
}
