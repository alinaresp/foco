ALTER TABLE "pomodoro_sessions" ADD COLUMN "origin_workspace_id" uuid;--> statement-breakpoint
-- Las que ya perdieron su tarea también: el evento con el que empezaron dice de qué workspace era. Si no
-- está, es que se borró el workspace entero y se lo llevó: el UUID nulo, que no es ninguno, la distingue de
-- una que empezó sin tarea, cuyo evento sigue ahí. Los de después no sirven: salen ya sin workspace.
-- De una pasada: no hay índice por el id de la sesión.
UPDATE "pomodoro_sessions" AS s SET "origin_workspace_id" = coalesce(s."workspace_id",
  CASE WHEN o."session_id" IS NULL THEN '00000000-0000-0000-0000-000000000000'::uuid
    ELSE o."workspace_id" END)
FROM "pomodoro_sessions" AS p LEFT JOIN (
  SELECT e."payload"->>'sessionId' AS "session_id", e."workspace_id"
  FROM "events" AS e WHERE e."type" = 'pomodoro.started'
) AS o ON o."session_id" = p."id"::text
WHERE p."id" = s."id" AND s."kind" = 'focus';
