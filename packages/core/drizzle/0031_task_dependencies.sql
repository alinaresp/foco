CREATE TABLE "task_dependencies" (
	"from_task_id" uuid NOT NULL,
	"to_task_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_dependencies_from_task_id_to_task_id_pk" PRIMARY KEY("from_task_id","to_task_id"),
	CONSTRAINT "task_dependencies_type_valid" CHECK ("task_dependencies"."type" IN ('blocks', 'relates_to', 'duplicates')),
	CONSTRAINT "task_dependencies_not_self" CHECK ("task_dependencies"."from_task_id" <> "task_dependencies"."to_task_id")
);
--> statement-breakpoint
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_from_fk" FOREIGN KEY ("from_task_id","workspace_id") REFERENCES "public"."tasks"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dependencies" ADD CONSTRAINT "task_dependencies_to_fk" FOREIGN KEY ("to_task_id","workspace_id") REFERENCES "public"."tasks"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_dependencies_pair_unique" ON "task_dependencies" USING btree (least("from_task_id", "to_task_id"),greatest("from_task_id", "to_task_id"));--> statement-breakpoint
CREATE INDEX "task_dependencies_to_idx" ON "task_dependencies" USING btree ("to_task_id");