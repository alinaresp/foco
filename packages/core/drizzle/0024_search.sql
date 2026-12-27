ALTER TABLE "tasks" ADD COLUMN "search_vector" "tsvector" DEFAULT ''::tsvector NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "search_vector" "tsvector" DEFAULT ''::tsvector NOT NULL;--> statement-breakpoint
CREATE INDEX "tasks_search_idx" ON "tasks" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "comments_search_idx" ON "comments" USING gin ("search_vector");--> statement-breakpoint
-- Búsqueda (TRD D110). Texto y consulta pasan por la misma función: sin tildes ni signos, para que
-- «diseno» encuentre «diseño» y «foo-bar» sean dos palabras en los dos lados. El tope deja el vector
-- lejos de su máximo (1 MB): una descripción enorme se guarda igual y se busca por su principio.
CREATE FUNCTION public.foco_search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT left(
    regexp_replace(
      regexp_replace(normalize(value, NFD), '[\u0300-\u036f]', '', 'g'),
      '[!-/:-@\[-`{-~¡¿«»]+', ' ', 'g'
    ),
    50000
  )
$$;--> statement-breakpoint
-- Cada palabra, como está escrita (también para buscar por su principio) y por su raíz en español.
CREATE FUNCTION public.foco_search_vector(value text) RETURNS tsvector
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT to_tsvector('pg_catalog.simple', public.foco_search_text(value))
    || to_tsvector('pg_catalog.spanish', public.foco_search_text(value))
$$;--> statement-breakpoint
-- Todas las palabras, cada una por su principio o por su raíz. Nada de lo escrito es un operador: la
-- palabra va entre comillas y ya no lleva ninguna dentro. De una sola letra, solo tal cual: por su
-- principio casaría con medio workspace. Sin palabras, nulo: no encuentra nada.
CREATE FUNCTION public.foco_search_query(value text) RETURNS tsquery
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
  word text;
  part tsquery;
  whole tsquery;
BEGIN
  FOREACH word IN ARRAY regexp_split_to_array(public.foco_search_text(value), '\s+') LOOP
    CONTINUE WHEN word = '';
    part := to_tsquery('pg_catalog.simple',
      '''' || word || '''' || CASE WHEN length(word) > 1 THEN ':*' ELSE '' END);
    -- Solo signos que no son una palabra, como un emoji.
    CONTINUE WHEN numnode(part) = 0;
    part := part || plainto_tsquery('pg_catalog.spanish', word);
    whole := CASE WHEN whole IS NULL THEN part ELSE whole && part END;
  END LOOP;
  RETURN whole;
END $$;--> statement-breakpoint
-- El título pesa más que la descripción.
CREATE FUNCTION public.foco_task_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_vector := setweight(public.foco_search_vector(NEW.title), 'A')
    || setweight(public.foco_search_vector(NEW.description_md), 'D');
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER tasks_search BEFORE INSERT OR UPDATE OF title, description_md, search_vector
ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.foco_task_search();--> statement-breakpoint
CREATE FUNCTION public.foco_comment_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_vector := public.foco_search_vector(NEW.body_md);
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER comments_search BEFORE INSERT OR UPDATE OF body_md, search_vector
ON public.comments FOR EACH ROW EXECUTE FUNCTION public.foco_comment_search();--> statement-breakpoint
-- Lo que ya había: el trigger calcula el suyo.
UPDATE public.tasks SET search_vector = ''::tsvector;--> statement-breakpoint
UPDATE public.comments SET search_vector = ''::tsvector;
