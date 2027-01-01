// Las variables de entorno que leen los servicios, sacadas del código que las valida (packages/core/src/env.ts).
import { join } from "node:path";

const source = join(import.meta.dirname, "../packages/core/src/env.ts");

export async function validated(): Promise<string[]> {
  const text = await Bun.file(source).text();
  const names = [...text.matchAll(/^\s+([A-Z][A-Z_]+): (?:fromEnv\(|emailList)/gm)];
  // FOCO_ENV se resuelve aparte (TRD D30).
  return [...new Set(names.map(([, name]) => name!)), "FOCO_ENV"];
}
