-- Búsqueda (TRD D110). La raíz en español se saca del texto con sus tildes («enviaría» y
-- «enviar» solo la comparten así) y del texto sin ellas, en los dos lados. Y la puntuación que no
-- es ASCII (raya, puntos suspensivos, comillas, flechas) también separa palabras. Va por rangos: las
-- clases como [[:alnum:]] dependen del idioma con que se creó la base.
CREATE OR REPLACE FUNCTION public.foco_search_words(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT left(
    regexp_replace(
      normalize(value, NFC),
      '[!-/:-@\[-`{-~\u00a1-\u00a9\u00ab-\u00b4\u00b6-\u00b9\u00bb-\u00bf\u00d7\u00f7\u2010-\u2027\u2030-\u205e\u20a0-\u20cf\u2190-\u2bff\u2e00-\u2e7f\u3001-\u3003\u3008-\u3011\u3014-\u301f\u3030\u30fb\ufe10-\ufe1f\ufe30-\ufe6f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u060c\u061b\u061f\u06d4\u0964\u0965]+',
      ' ', 'g'
    ),
    50000
  )
$$;--> statement-breakpoint
-- Las mismas palabras, sin tildes.
CREATE OR REPLACE FUNCTION public.foco_search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT regexp_replace(normalize(public.foco_search_words(value), NFD), '[\u0300-\u036f]', '', 'g')
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.foco_search_vector(value text) RETURNS tsvector
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT to_tsvector('pg_catalog.simple', public.foco_search_text(value))
    || to_tsvector('pg_catalog.spanish', public.foco_search_text(value))
    || to_tsvector('pg_catalog.spanish', public.foco_search_words(value))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.foco_search_query(value text) RETURNS tsquery
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
  written text;
  word text;
  part tsquery;
  whole tsquery;
BEGIN
  FOREACH written IN ARRAY regexp_split_to_array(public.foco_search_words(value), '\s+') LOOP
    word := public.foco_search_text(written);
    CONTINUE WHEN word = '';
    part := to_tsquery('pg_catalog.simple',
      '''' || word || '''' || CASE WHEN length(word) > 1 THEN ':*' ELSE '' END);
    -- Solo signos que no son una palabra, como un emoji.
    CONTINUE WHEN numnode(part) = 0;
    part := part || plainto_tsquery('pg_catalog.spanish', word)
      || plainto_tsquery('pg_catalog.spanish', written);
    whole := CASE WHEN whole IS NULL THEN part ELSE whole && part END;
  END LOOP;
  RETURN whole;
END $$;--> statement-breakpoint
-- Lo que ya había: el trigger calcula el suyo.
UPDATE public.tasks SET search_vector = ''::tsvector;--> statement-breakpoint
UPDATE public.comments SET search_vector = ''::tsvector;
