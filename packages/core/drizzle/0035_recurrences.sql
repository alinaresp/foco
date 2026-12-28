CREATE TABLE "recurrences" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"task_id" uuid NOT NULL,
	"rule" text NOT NULL,
	"mode" text NOT NULL,
	"occurrence_date" date NOT NULL,
	"next_date" date NOT NULL,
	"ran_on" date,
	"ran_times" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recurrences_task_unique" UNIQUE("task_id"),
	CONSTRAINT "recurrences_mode_valid" CHECK ("recurrences"."mode" IN ('done', 'date')),
	CONSTRAINT "recurrences_next_after" CHECK ("recurrences"."next_date" > "recurrences"."occurrence_date")
);
--> statement-breakpoint
ALTER TABLE "recurrences" ADD CONSTRAINT "recurrences_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurrences" ADD CONSTRAINT "recurrences_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recurrences_next_idx" ON "recurrences" USING btree ("next_date");--> statement-breakpoint
CREATE INDEX "recurrences_created_by_idx" ON "recurrences" USING btree ("created_by");