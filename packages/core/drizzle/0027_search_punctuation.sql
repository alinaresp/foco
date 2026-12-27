-- Búsqueda (TRD D110). Qué signos separan palabras lo dice Unicode y no una lista, que siempre se deja
-- alguno. Con la intercalación `pg_c_utf8`, que trae Postgres, no depende del idioma con que se creó la
-- base.
CREATE OR REPLACE FUNCTION public.foco_search_words(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT left(
    regexp_replace(normalize(value, NFC), '[[:punct:]]+' COLLATE pg_catalog.pg_c_utf8, ' ', 'g'),
    50000
  )
$$;--> statement-breakpoint
-- Lo que ya había: el trigger calcula el suyo.
UPDATE public.tasks SET search_vector = ''::tsvector;--> statement-breakpoint
UPDATE public.comments SET search_vector = ''::tsvector;
