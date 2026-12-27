CREATE TABLE "automation_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"automation_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"task_id" uuid,
	"chain_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_runs_once" UNIQUE("automation_id","event_id"),
	CONSTRAINT "automation_runs_outcome_valid" CHECK ("automation_runs"."outcome" IN ('done', 'failed', 'paused', 'cut')),
	CONSTRAINT "automation_runs_reason_unless_done" CHECK (("automation_runs"."reason" IS NULL) = ("automation_runs"."outcome" = 'done'))
);
--> statement-breakpoint
ALTER TABLE "notification_prefs" DROP CONSTRAINT "notification_prefs_kind_valid";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_valid";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_one_resource";--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "chain_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "chain_depth" integer;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_runs_latest_idx" ON "automation_runs" USING btree ("automation_id","id");--> statement-breakpoint
CREATE INDEX "automation_runs_chain_idx" ON "automation_runs" USING btree ("chain_id");--> statement-breakpoint
CREATE INDEX "automation_runs_event_idx" ON "automation_runs" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "automation_runs_task_idx" ON "automation_runs" USING btree ("task_id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_chain_complete" CHECK (num_nonnulls("events"."chain_id", "events"."chain_depth") <> 1 AND "events"."chain_depth" > 0);--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD CONSTRAINT "notification_prefs_kind_valid" CHECK ("notification_prefs"."kind" IN ('mention', 'assignment', 'reply', 'comment', 'task_moved', 'shared', 'automation', 'automation_paused'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_valid" CHECK ("notifications"."kind" IN ('mention', 'assignment', 'reply', 'comment', 'task_moved', 'shared', 'automation', 'automation_paused'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_one_resource" CHECK (num_nonnulls("notifications"."project_id", "notifications"."task_id") = 1 AND ("notifications"."project_id" IS NULL OR "notifications"."kind" IN ('shared', 'automation_paused')));