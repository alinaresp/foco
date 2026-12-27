// Lo que hay en el router, para los tests que lo recorren entero.
import { appRouter } from "../src/router";

interface Schema {
  shape?: Record<string, unknown>;
  options?: Schema[];
  unwrap?: () => Schema;
  safeParse: (value: unknown) => { success: boolean };
}
interface Definition {
  _def: { type: "query" | "mutation"; inputs: Schema[] };
}
/** Los campos de una entrada; una lista por cada forma que admita. */
function formsOf(schema: Schema): string[][] {
  if (schema.shape !== undefined) return [Object.keys(schema.shape)];
  if (schema.options !== undefined) return schema.options.flatMap(formsOf);
  return schema.unwrap === undefined ? [[]] : formsOf(schema.unwrap());
}
/** Todos los del router, con los campos que pide cada uno: uno nuevo entra solo en los barridos. */
export const procedures = Object.entries(
  appRouter._def.procedures as unknown as Record<string, Definition>,
).map(([path, { _def }]) => ({
  path,
  type: _def.type,
  forms: _def.inputs.length === 0 ? [[]] : _def.inputs.flatMap(formsOf),
  accepts: (input: unknown) => _def.inputs.every((schema) => schema.safeParse(input).success),
}));
