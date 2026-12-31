CREATE TABLE "kairan"."department" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"role_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kairan"."department_member" (
	"department_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	CONSTRAINT "department_member_department_id_account_id_pk" PRIMARY KEY("department_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "kairan"."document_department" (
	"document_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	CONSTRAINT "document_department_document_id_department_id_pk" PRIMARY KEY("document_id","department_id")
);
--> statement-breakpoint
CREATE TABLE "kairan"."invite" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"withdrawn_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "kairan"."invite_use" (
	"invite_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"used_at" timestamp with time zone NOT NULL,
	CONSTRAINT "invite_use_invite_id_account_id_pk" PRIMARY KEY("invite_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "kairan"."membership" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"label" text NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "kairan"."organization" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"owner_account_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kairan"."permission" (
	"name" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kairan"."role" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"built_in" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kairan"."role_permission" (
	"role_id" uuid NOT NULL,
	"permission" text NOT NULL,
	CONSTRAINT "role_permission_role_id_permission_pk" PRIMARY KEY("role_id","permission")
);
--> statement-breakpoint
ALTER TABLE "kairan"."event" ALTER COLUMN "document_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."event" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "kairan"."department" ADD CONSTRAINT "department_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."department" ADD CONSTRAINT "department_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "kairan"."role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."department_member" ADD CONSTRAINT "department_member_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "kairan"."department"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."department_member" ADD CONSTRAINT "department_member_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."document_department" ADD CONSTRAINT "document_department_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."document_department" ADD CONSTRAINT "document_department_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "kairan"."department"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."invite" ADD CONSTRAINT "invite_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."invite" ADD CONSTRAINT "invite_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "kairan"."role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."invite_use" ADD CONSTRAINT "invite_use_invite_id_invite_id_fk" FOREIGN KEY ("invite_id") REFERENCES "kairan"."invite"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."invite_use" ADD CONSTRAINT "invite_use_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."membership" ADD CONSTRAINT "membership_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."membership" ADD CONSTRAINT "membership_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."membership" ADD CONSTRAINT "membership_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "kairan"."role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."organization" ADD CONSTRAINT "organization_owner_account_id_account_id_fk" FOREIGN KEY ("owner_account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."role" ADD CONSTRAINT "role_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."role_permission" ADD CONSTRAINT "role_permission_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "kairan"."role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."role_permission" ADD CONSTRAINT "role_permission_permission_permission_name_fk" FOREIGN KEY ("permission") REFERENCES "kairan"."permission"("name") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "department_team_name" ON "kairan"."department" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "invite_token_hash" ON "kairan"."invite" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "invite_team" ON "kairan"."invite" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_one_active" ON "kairan"."membership" USING btree ("account_id") WHERE "kairan"."membership"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "membership_team_label" ON "kairan"."membership" USING btree ("organization_id","label");--> statement-breakpoint
CREATE INDEX "membership_team" ON "kairan"."membership" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "role_team_name" ON "kairan"."role" USING btree ("organization_id",lower("name"));--> statement-breakpoint
ALTER TABLE "kairan"."event" ADD CONSTRAINT "event_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_organization" ON "kairan"."event" USING btree ("organization_id","id");--> statement-breakpoint
ALTER TABLE "kairan"."event" ADD CONSTRAINT "event_subject" CHECK ("kairan"."event"."document_id" is not null or "kairan"."event"."organization_id" is not null);
--> statement-breakpoint
INSERT INTO "kairan"."permission" ("name") VALUES ('doc:read'), ('doc:edit'), ('doc:approve'), ('doc:delete');
