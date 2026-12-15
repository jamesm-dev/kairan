ALTER TABLE "kairan"."invite" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "kairan"."invite" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "kairan"."invite" ADD COLUMN "document_role_id" uuid;--> statement-breakpoint
ALTER TABLE "kairan"."invite_use" ADD COLUMN "once" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."invite" ADD CONSTRAINT "invite_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."invite" ADD CONSTRAINT "invite_document_role_id_role_id_fk" FOREIGN KEY ("document_role_id") REFERENCES "kairan"."role"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invite_document" ON "kairan"."invite" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invite_use_once" ON "kairan"."invite_use" USING btree ("invite_id") WHERE "kairan"."invite_use"."once";--> statement-breakpoint
ALTER TABLE "kairan"."invite" ADD CONSTRAINT "invite_document_personal" CHECK (("kairan"."invite"."document_id" is null or "kairan"."invite"."email" is not null) and ("kairan"."invite"."document_role_id" is null or "kairan"."invite"."document_id" is not null));