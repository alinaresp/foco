CREATE TABLE "automation_due_tasks" (
	"automation_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"due_time" time,
	CONSTRAINT "automation_due_tasks_once" UNIQUE NULLS NOT DISTINCT("automation_id","task_id","due_date","due_time")
);
--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN "next_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "due_notices" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "automation_due_tasks" ADD CONSTRAINT "automation_due_tasks_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_due_tasks" ADD CONSTRAINT "automation_due_tasks_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_due_tasks_task_idx" ON "automation_due_tasks" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "due_notices_event_idx" ON "due_notices" USING btree ("event_id");