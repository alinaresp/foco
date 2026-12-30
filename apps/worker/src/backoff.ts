// Espera creciente para lo que el worker mira cada poco y falla siempre: una serie o una regla rota no se
// reintenta, ni llena el log, en cada pasada. En memoria: al reiniciar se prueba otra vez.
export interface Backoff {
  /** Si ya se puede intentar. */
  ready(id: string, nowMs?: number): boolean;
  /** Ha vuelto a fallar; devuelve cuánto se espera. */
  failed(id: string, nowMs?: number): number;
  succeeded(id: string): void;
  /** Olvida los que ya no están entre los que tocan. */
  keep(ids: readonly string[]): void;
}

export function createBackoff({ firstMs, maxMs }: { firstMs: number; maxMs: number }): Backoff {
  const waiting = new Map<string, { waitMs: number; untilMs: number }>();
  // Con el reloj que no salta: un cambio de hora del equipo no la alarga.
  const clock = () => performance.now();
  return {
    ready: (id, nowMs = clock()) => nowMs >= (waiting.get(id)?.untilMs ?? -Infinity),
    failed(id, nowMs = clock()) {
      const before = waiting.get(id);
      const waitMs = Math.min(before === undefined ? firstMs : before.waitMs * 2, maxMs);
      waiting.set(id, { waitMs, untilMs: nowMs + waitMs });
      return waitMs;
    },
    succeeded: (id) => void waiting.delete(id),
    keep(ids) {
      const still = new Set(ids);
      for (const id of waiting.keys()) if (!still.has(id)) waiting.delete(id);
    },
  };
}
