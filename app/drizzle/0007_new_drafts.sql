CREATE TABLE "kairan"."new_draft" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"title" text NOT NULL,
	"text" text NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone NOT NULL,
	"saved_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kairan"."new_draft" ADD CONSTRAINT "new_draft_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."new_draft" ADD CONSTRAINT "new_draft_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "new_draft_author" ON "kairan"."new_draft" USING btree ("account_id","organization_id","saved_at");