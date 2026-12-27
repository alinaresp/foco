CREATE TABLE "custom_field_defs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_field_defs_id_workspace_type_unique" UNIQUE("id","workspace_id","type"),
	CONSTRAINT "custom_field_defs_type_valid" CHECK ("custom_field_defs"."type" IN ('text', 'number', 'date', 'checkbox', 'select')),
	CONSTRAINT "custom_field_defs_options_valid" CHECK (jsonb_typeof("custom_field_defs"."options") = 'array'
        AND ("custom_field_defs"."type" = 'select') = ("custom_field_defs"."options" <> '[]'::jsonb))
);
--> statement-breakpoint
CREATE TABLE "custom_field_values" (
	"task_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" text NOT NULL,
	"value" jsonb NOT NULL,
	CONSTRAINT "custom_field_values_task_id_field_id_pk" PRIMARY KEY("task_id","field_id"),
	CONSTRAINT "custom_field_values_value_typed" CHECK (jsonb_typeof("custom_field_values"."value") = CASE "custom_field_values"."type"
        WHEN 'number' THEN 'number' WHEN 'checkbox' THEN 'boolean' ELSE 'string' END)
);
--> statement-breakpoint
ALTER TABLE "custom_field_defs" ADD CONSTRAINT "custom_field_defs_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_task_fk" FOREIGN KEY ("task_id","workspace_id") REFERENCES "public"."tasks"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_field_fk" FOREIGN KEY ("field_id","workspace_id","type") REFERENCES "public"."custom_field_defs"("id","workspace_id","type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "custom_field_defs_project_name_unique" ON "custom_field_defs" USING btree ("project_id",lower("name"));--> statement-breakpoint
CREATE INDEX "custom_field_values_field_idx" ON "custom_field_values" USING btree ("field_id");