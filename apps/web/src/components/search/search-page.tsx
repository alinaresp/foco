"use client";

// `/buscar` (FLUJO §20): lo mismo que la paleta, en una página; a ella lleva la navegación del móvil.
import { useEffect, useRef } from "react";
import { SearchMenu, type SearchScope } from "./search-menu";
import { useGo } from "./use-go";

export function SearchPage({ scope }: { scope: SearchScope }) {
  const { go, link } = useGo();
  const box = useRef<HTMLDivElement>(null);
  // Se viene a escribir.
  useEffect(() => box.current?.querySelector("input")?.focus(), []);
  return (
    <div ref={box}>
      {link}
      <SearchMenu scope={scope} go={go} />
    </div>
  );
}
