"use client";

// Un grupo de Mis tareas que se pliega (FLUJO §6): su título es el botón.
import { ChevronDown } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

export function Foldable({
  title,
  children,
}: {
  /** Lo que nombra el grupo y, si lo dice, cuántas tiene. */
  title: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(true);
  return (
    <>
      <h2 className="text-base font-semibold">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="hover:bg-muted -ml-2 inline-flex min-h-11 items-center gap-2 rounded-control px-2"
        >
          <ChevronDown
            aria-hidden="true"
            className={`size-5 transition-transform duration-150 ${open ? "" : "-rotate-90"}`}
          />
          {title}
        </button>
      </h2>
      <div
        id={id}
        hidden={!open}
        className="appear flex flex-col items-start gap-3 [&[hidden]]:hidden"
      >
        {children}
      </div>
    </>
  );
}
