"use client";

// «Compartido conmigo» se pintó antes de que la página empezara a escuchar: si entretanto cambió un
// acceso, se vuelve a pedir. Desde entonces avisa el marco (`grant.own_changed`).
import type { SharedWithMe } from "@foco/core";
import { userChannel } from "@foco/core/realtime-protocol";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useTRPC } from "../api/trpc";
import { useChannels } from "../realtime/realtime-provider";
import { refreshIfChanged } from "../realtime/refresh";

export function LiveShared({ userId, shared }: { userId: string; shared: SharedWithMe }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const trpc = useTRPC();
  const shown = JSON.stringify(shared);
  const checking = useRef<AbortController | null>(null);
  const check = () => {
    checking.current?.abort();
    checking.current = new AbortController();
    const changed = async () => {
      const options = trpc.grants.shared.queryOptions();
      // Una lectura que ya estaba en camino pudo salir antes del cambio: no vale.
      await queryClient.cancelQueries({ queryKey: options.queryKey });
      const now = await queryClient.fetchQuery({ ...options, staleTime: 0 });
      return JSON.stringify(now) !== shown;
    };
    void refreshIfChanged(changed, () => router.refresh(), checking.current.signal);
  };
  const latest = useRef(check);
  useEffect(() => {
    latest.current = check;
  });
  // El canal puede venir escuchándose de la página anterior: entonces no habrá una primera puesta al día.
  useEffect(() => {
    latest.current();
    return () => checking.current?.abort();
  }, []);
  useChannels([userChannel(userId)], { resync: (first) => (first ? latest.current() : undefined) });
  return null;
}
