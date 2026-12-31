// Mirar por dentro la transacción de un caso de uso: cuántas sentencias manda, o hacer que falle una.
import type { TestDb } from "./db";

type Method = "select" | "insert" | "update" | "delete" | "execute";
const METHODS = new Set<PropertyKey>(["select", "insert", "update", "delete", "execute"]);

/** La misma base; `on` se llama con cada sentencia de sus transacciones, y si lanza, falla esa. */
export function watchTx(db: TestDb, on: (method: Method, args: unknown[]) => void): TestDb {
  const watched = <T extends object>(tx: T): T =>
    new Proxy(tx, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if (METHODS.has(key)) on(key as Method, args);
          return Reflect.apply(value, target, args) as unknown;
        };
      },
    });
  return new Proxy(db, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (key !== "transaction") return value;
      return (run: (tx: object) => Promise<unknown>, config?: never) =>
        target.transaction((tx) => run(watched(tx)), config);
    },
  });
}
