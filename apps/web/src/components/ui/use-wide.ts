"use client";

import { useSyncExternalStore } from "react";

const WIDE = "(width >= 48rem)";
const subscribe = (changed: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

/** Tablet o escritorio (DESIGN-SYSTEM §5). `false` hasta que el navegador lo dice: no decide qué se ve,
 * que es cosa del CSS, sino qué se descarga. */
export const useWide = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
