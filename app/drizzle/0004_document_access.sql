CREATE TABLE "kairan"."document_share" (
	"document_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "document_share_document_id_account_id_pk" PRIMARY KEY("document_id","account_id")
);
--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "kairan"."document_share" ADD CONSTRAINT "document_share_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."document_share" ADD CONSTRAINT "document_share_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."document_share" ADD CONSTRAINT "document_share_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "kairan"."role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_share_account" ON "kairan"."document_share" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD CONSTRAINT "document_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_organization" ON "kairan"."document" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "document_department_department" ON "kairan"."document_department" USING btree ("department_id");