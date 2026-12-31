CREATE TABLE "kairan"."access_reset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"made_by" uuid,
	"made_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "access_reset_one_end" CHECK ("kairan"."access_reset"."used_at" is null or "kairan"."access_reset"."withdrawn_at" is null)
);
--> statement-breakpoint
ALTER TABLE "kairan"."organization" ADD COLUMN "check_cap_cents" integer DEFAULT 2000 NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."team_key" ADD COLUMN "failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "kairan"."team_key" ADD COLUMN "failure" text;--> statement-breakpoint
ALTER TABLE "kairan"."access_reset" ADD CONSTRAINT "access_reset_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."access_reset" ADD CONSTRAINT "access_reset_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."access_reset" ADD CONSTRAINT "access_reset_made_by_account_id_fk" FOREIGN KEY ("made_by") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_reset_token" ON "kairan"."access_reset" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "access_reset_account" ON "kairan"."access_reset" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "access_reset_one_open" ON "kairan"."access_reset" USING btree ("account_id") WHERE "kairan"."access_reset"."used_at" is null and "kairan"."access_reset"."withdrawn_at" is null;--> statement-breakpoint
CREATE INDEX "check_entry_month" ON "kairan"."check_entry" USING btree ("organization_id","finished_at");--> statement-breakpoint
ALTER TABLE "kairan"."organization" ADD CONSTRAINT "organization_check_cap" CHECK ("kairan"."organization"."check_cap_cents" >= 0 and "kairan"."organization"."check_cap_cents" <= 10000000);--> statement-breakpoint
ALTER TABLE "kairan"."team_key" ADD CONSTRAINT "team_key_failure" CHECK ("kairan"."team_key"."failure" is null or "kairan"."team_key"."failure" in ('refused', 'no_credit', 'gone', 'other'));--> statement-breakpoint
ALTER TABLE "kairan"."team_key" ADD CONSTRAINT "team_key_failure_pair" CHECK (("kairan"."team_key"."failed_at" is null) = ("kairan"."team_key"."failure" is null));