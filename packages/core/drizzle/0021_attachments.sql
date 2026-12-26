CREATE TABLE "attachment_removals" (
	"storage_key" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"size_bytes" integer NOT NULL,
	"removed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attachments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"comment_id" uuid,
	"uploaded_by" uuid,
	"storage_key" uuid NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachments_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "attachments_size_positive" CHECK ("attachments"."size_bytes" > 0),
	CONSTRAINT "attachments_name_not_empty" CHECK ("attachments"."name" <> '')
);
--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploaded_by_user_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_task_same_workspace_fk" FOREIGN KEY ("task_id","workspace_id") REFERENCES "public"."tasks"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_comment_same_task_fk" FOREIGN KEY ("comment_id","task_id") REFERENCES "public"."comments"("id","task_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_removals_workspace_idx" ON "attachment_removals" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "attachment_removals_removed_at_idx" ON "attachment_removals" USING btree ("removed_at");--> statement-breakpoint
CREATE INDEX "attachments_workspace_idx" ON "attachments" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "attachments_task_idx" ON "attachments" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "attachments_comment_idx" ON "attachments" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX "attachments_uploaded_by_idx" ON "attachments" USING btree ("uploaded_by");--> statement-breakpoint
-- El archivo de una fila borrada, también en cascada, queda apuntado para retirarlo después (TRD D41, D104).
CREATE FUNCTION public.foco_attachment_removed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.attachment_removals (storage_key, workspace_id, size_bytes)
  VALUES (OLD.storage_key, OLD.workspace_id, OLD.size_bytes);
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER attachments_removed AFTER DELETE ON "attachments"
FOR EACH ROW EXECUTE FUNCTION public.foco_attachment_removed();
