"use client";

// Puntos de paginación del tablero en móvil (DESIGN-SYSTEM §5): qué columna se ve de cuántas hay. Solo
// para la vista: se cambia de columna deslizando, y quien usa un lector tiene cada columna con su
// nombre. En «Nueva columna», que va detrás de la última, no hay ninguno marcado.
import { type RefObject, useEffect, useState } from "react";
import { currentColumn } from "./current-column";

export function ColumnDots({
  scroller,
  count,
}: {
  scroller: RefObject<HTMLElement | null>;
  count: number;
}) {
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const measure = () => {
      const { scrollLeft, scrollWidth, clientWidth, children } = element;
      const boxes = [...children].map((child) => ({
        left: (child as HTMLElement).offsetLeft,
        shown: child.getClientRects().length > 0,
      }));
      setCurrent(currentColumn({ scrollLeft, scrollWidth, clientWidth, boxes }));
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    return () => element.removeEventListener("scroll", measure);
  }, [count, scroller]);
  if (count < 2) return null;
  return (
    <div aria-hidden="true" className="flex flex-wrap justify-center gap-2 md:hidden">
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          data-current={index === current ? "" : undefined}
          className="border-input data-current:border-primary data-current:bg-primary size-2 rounded-full border transition-colors duration-150"
        />
      ))}
    </div>
  );
}
