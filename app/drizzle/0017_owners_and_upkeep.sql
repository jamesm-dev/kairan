CREATE TABLE "kairan"."freshness_ask" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"asked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kairan"."notice" DROP CONSTRAINT "notice_kind";--> statement-breakpoint
ALTER TABLE "kairan"."notice_setting" DROP CONSTRAINT "notice_setting_kind";--> statement-breakpoint
ALTER TABLE "kairan"."notice_setting" DROP CONSTRAINT "notice_setting_live";--> statement-breakpoint
ALTER TABLE "kairan"."notice_setting" DROP CONSTRAINT "notice_setting_email";--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD COLUMN "owner_account_id" uuid;--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD COLUMN "sign_off" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD COLUMN "fresh_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."draft" ADD COLUMN "base_text" text;--> statement-breakpoint
ALTER TABLE "kairan"."draft" ADD COLUMN "touched" text;--> statement-breakpoint
ALTER TABLE "kairan"."section" ADD COLUMN "reviewed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."submission" ADD COLUMN "owner_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "kairan"."freshness_ask" ADD CONSTRAINT "freshness_ask_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "freshness_ask_section" ON "kairan"."freshness_ask" USING btree ("section_id","asked_at");--> statement-breakpoint
CREATE INDEX "freshness_ask_account" ON "kairan"."freshness_ask" USING btree ("account_id","document_id");--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD CONSTRAINT "document_owner_account_id_account_id_fk" FOREIGN KEY ("owner_account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD CONSTRAINT "document_sign_off" CHECK (not "kairan"."document"."sign_off" or "kairan"."document"."owner_account_id" is not null);--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD CONSTRAINT "document_fresh_days" CHECK ("kairan"."document"."fresh_days" > 0);--> statement-breakpoint
ALTER TABLE "kairan"."notice" ADD CONSTRAINT "notice_kind" CHECK ("kairan"."notice"."kind" in ('needs_answer', 'owner_decision', 'clash_with_yours', 'objected_to_yours', 'returned_to_you', 'fresh_check', 'overridden', 'owner_edit', 'official', 'draft_overtaken', 'submitted', 'answered', 'clash', 'document', 'update'));--> statement-breakpoint
ALTER TABLE "kairan"."notice_setting" ADD CONSTRAINT "notice_setting_kind" CHECK ("kairan"."notice_setting"."kind" in ('needs_answer', 'owner_decision', 'clash_with_yours', 'objected_to_yours', 'returned_to_you', 'fresh_check', 'overridden', 'owner_edit', 'official', 'draft_overtaken', 'submitted', 'answered', 'clash', 'document', 'update'));--> statement-breakpoint
ALTER TABLE "kairan"."notice_setting" ADD CONSTRAINT "notice_setting_live" CHECK (not "kairan"."notice_setting"."daily" or "kairan"."notice_setting"."kind" not in ('needs_answer', 'owner_decision', 'clash_with_yours'));--> statement-breakpoint
ALTER TABLE "kairan"."notice_setting" ADD CONSTRAINT "notice_setting_email" CHECK ("kairan"."notice_setting"."email" or "kairan"."notice_setting"."kind" not in ('needs_answer', 'owner_decision'));--> statement-breakpoint
-- By hand (ADR-0038 rule 5): every section starts from when its document was made...
UPDATE "kairan"."section" SET "reviewed_at" = "d"."created_at" FROM "kairan"."document" "d" WHERE "d"."id" = "section"."document_id";--> statement-breakpoint
-- ...or, when it was added or its words were edited officially, from the newest such entry. An edit that only
-- changed a list number or blank space at the end is not a review: the same test as the History page (documents/history.ts, `words`).
UPDATE "kairan"."section" SET "reviewed_at" = "r"."at" FROM (
	SELECT "e"."document_id", "e"."section_id", max("e"."at") AS "at"
	FROM "kairan"."event" "e"
	WHERE "e"."document_id" IS NOT NULL AND "e"."section_id" IS NOT NULL AND (
		"e"."type" = 'section.added'
		OR ("e"."type" = 'section.edited' AND
			regexp_replace(rtrim("e"."before", E' \t\r\n\f'), '^(\s*)[0-9]{1,9}(?=[.)](\s|$))', '\1' || chr(10))
			IS DISTINCT FROM
			regexp_replace(rtrim("e"."after", E' \t\r\n\f'), '^(\s*)[0-9]{1,9}(?=[.)](\s|$))', '\1' || chr(10)))
	)
	GROUP BY "e"."document_id", "e"."section_id"
) "r" WHERE "r"."document_id" = "section"."document_id" AND "r"."section_id" = "section"."id";--> statement-breakpoint
-- Made after the two updates, so they do not maintain it row by row.
CREATE INDEX "section_document_reviewed" ON "kairan"."section" USING btree ("document_id","reviewed_at");--> statement-breakpoint
-- By hand: the fifth permission, in no built-in role (ADR-0037 rule 10), as 0003 added the first four.
INSERT INTO "kairan"."permission" ("name") VALUES ('doc:override');
