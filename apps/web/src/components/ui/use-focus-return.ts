// Devolver el foco cuando el control que lo tenía se va de la página: al cancelar una confirmación, al
// hacerla (la fila se quita, o cambia de sitio, al releer los datos) o mientras se envía (un control
// desactivado lo pierde). Sin esto, quien usa teclado o lector vuelve al principio (WCAG 2.4.3).
import { useCallback, useEffect, useRef } from "react";

/** El foco no está en ningún control que se pueda usar. */
const lost = () => {
  const active = document.activeElement;
  return active === null || active === document.body || active.matches(":disabled");
};

/** Solas no hacen nada: pulsarlas no es seguir con otra cosa. */
const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock"]);

/** El primero que siga a la vista: uno plegado no cuenta. */
const controlOf = ({ ids }: Return) =>
  ids
    .map((id) => document.getElementById(id))
    .find((one) => one !== null && one.getClientRects().length > 0);

interface Return {
  ids: readonly string[];
  /** Los datos que había al terminar la acción; `null` si no hay nada que releer. */
  until: unknown;
  /** Ya se releyeron, o no hay nada que releer. Puede ser una lectura pedida antes por otro cambio, que aún no trae la acción. */
  reread: boolean;
  /** La persona ya hizo algo: lo siguiente es cosa suya. */
  acted: boolean;
}

/** `data`: lo que se vuelve a leer al terminar una acción; otra referencia es otra lectura. */
export function useFocusReturn(data: unknown) {
  const back = useRef<Return | null>(null);
  const latest = useRef(data);
  // En cada pintado: la fila puede irse, o volver a activarse su botón, varios después.
  useEffect(() => {
    latest.current = data;
    const target = back.current;
    if (target === null) return;
    if (target.until !== data) target.reread = true;
    if (lost()) {
      // Si está a la vista pero aún desactivado, se espera: no se salta al siguiente.
      const control = controlOf(target);
      control?.focus();
      if (control?.matches(":disabled") === true) return;
    }
    // Al cancelar, este efecto puede ser aún el del pintado anterior, sin el botón: solo se ha acabado
    // cuando el botón tiene el foco.
    const returned = target.until === null && document.activeElement === controlOf(target);
    if (returned || (target.reread && target.acted)) back.current = null;
  });
  useEffect(() => {
    const act = (event: Event) => {
      const target = back.current;
      if (target === null) return;
      if (event instanceof KeyboardEvent && MODIFIERS.has(event.key)) return;
      // Con su botón aún desactivado, el foco no ha podido volver: se le sigue esperando.
      const waiting = lost() && controlOf(target)?.matches(":disabled") === true;
      if (target.reread && !waiting) back.current = null;
      else target.acted = true;
    };
    document.addEventListener("keydown", act, true);
    document.addEventListener("pointerdown", act, true);
    return () => {
      document.removeEventListener("keydown", act, true);
      document.removeEventListener("pointerdown", act, true);
    };
  }, []);
  /** Al control que abrió lo que se cierra o, si no está, al primero de los demás que lo esté. */
  const cancelled = useCallback((...ids: readonly string[]) => {
    back.current = { ids, until: null, reread: true, acted: false };
  }, []);
  /** Al primero de estos que siga ahí, hasta que se vuelvan a leer los datos y la persona siga con
   * otra cosa. */
  const done = useCallback((...ids: readonly string[]) => {
    back.current = { ids, until: latest.current, reread: false, acted: false };
  }, []);
  return { cancelled, done };
}
