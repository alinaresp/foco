"use client";

// Ir a donde lleva un resultado. Con un enlace de verdad, que sigue en la página cuando la paleta ya se
// cerró: si hay algo sin guardar, la pregunta de `UnsavedProvider` lo ve pasar y puede repetirlo.
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

export function useGo(): { go: (href: string) => void; link: ReactNode } {
  const [target, setTarget] = useState<{ href: string } | null>(null);
  const anchor = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (target !== null) anchor.current?.click();
  }, [target]);
  return {
    go: useCallback((href: string) => setTarget({ href }), []),
    link:
      target === null ? null : (
        <Link ref={anchor} href={target.href} prefetch={false} hidden tabIndex={-1} />
      ),
  };
}
