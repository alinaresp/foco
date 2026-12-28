CREATE TABLE "due_notices" (
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"due_time" time,
	CONSTRAINT "due_notices_once" UNIQUE NULLS NOT DISTINCT("task_id","user_id","due_date","due_time")
);
--> statement-breakpoint
ALTER TABLE "notification_prefs" DROP CONSTRAINT "notification_prefs_kind_valid";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_valid";--> statement-breakpoint
ALTER TABLE "due_notices" ADD CONSTRAINT "due_notices_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "due_notices" ADD CONSTRAINT "due_notices_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "due_notices_user_idx" ON "due_notices" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "notification_prefs" ADD CONSTRAINT "notification_prefs_kind_valid" CHECK ("notification_prefs"."kind" IN ('mention', 'assignment', 'reply', 'comment', 'task_moved', 'due_soon', 'shared', 'automation', 'automation_paused'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_valid" CHECK ("notifications"."kind" IN ('mention', 'assignment', 'reply', 'comment', 'task_moved', 'due_soon', 'shared', 'automation', 'automation_paused'));