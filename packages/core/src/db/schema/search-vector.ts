// Lo que se busca de una fila (TRD D110). Lo escriben los triggers de la migración 0024, nunca el
// código: así no hay forma de guardar un texto sin que se pueda encontrar.
import { sql } from "drizzle-orm";
import { customType } from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const searchVector = () =>
  tsvector("search_vector")
    .default(sql`''::tsvector`)
    .notNull();
