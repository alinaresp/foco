// Cuántas contraseñas se pueden probar contra una cuenta (TRD D19). El cupo corto es de la pareja email
// e IP: quien insiste se bloquea a sí mismo, no a la dueña de la cuenta. El del email, más alto, frena un
// ataque repartido entre muchas IP; ese sí puede dejar fuera a la dueña hasta que pase la ventana.
import { RateLimiterMemory } from "rate-limiter-flexible";

interface Limit {
  points: number;
  durationSeconds: number;
}

export interface SignInAttempt {
  /** Entró: los fallos de esa IP se olvidan y el intento no cuenta para el email. */
  succeeded(): Promise<void>;
}

export interface SignInLimits {
  /** Gasta un intento, antes de mirar la contraseña; `null` si ya no quedan, y entonces no gasta. */
  take(email: string, ip: string | null): Promise<SignInAttempt | null>;
}

export function createSignInLimits(limits: {
  perEmailAndIp: Limit;
  perEmail: Limit;
}): SignInLimits {
  const perEmailAndIp = counter(limits.perEmailAndIp);
  const perEmail = counter(limits.perEmail);
  return {
    async take(rawEmail, ip) {
      const email = rawEmail.trim().toLowerCase();
      const pair = await perEmailAndIp.spend(`${ip ?? "desconocida"} ${email}`);
      if (pair === null) return null;
      const account = await perEmail.spend(email);
      if (account === null) {
        await pair.refund();
        return null;
      }
      return {
        async succeeded() {
          await pair.reset();
          await account.refund();
        },
      };
    },
  };
}

/** Un contador con su tope. `consume` de la librería suma también lo que rechaza; `spend`, no. */
function counter({ points, durationSeconds }: Limit) {
  const limiter = new RateLimiterMemory({ points, duration: durationSeconds });
  return {
    async spend(key: string) {
      const start = Temporal.Now.instant();
      const { consumedPoints, msBeforeNext } = await limiter.penalty(key);
      const end = start.add({ milliseconds: msBeforeNext });
      const spent = {
        /** Lo devuelve a la ventana de la que salió; en la siguiente sería un intento de más. */
        async refund() {
          if (Temporal.Instant.compare(Temporal.Now.instant(), end) < 0) await limiter.reward(key);
        },
        async reset() {
          await limiter.delete(key);
        },
      };
      if (consumedPoints <= points) return spent;
      await spent.refund();
      return null;
    },
  };
}
