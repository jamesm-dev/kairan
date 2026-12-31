CREATE TABLE "kairan"."check_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"document_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"submission_id" uuid,
	"revision" integer,
	"changes" jsonb,
	"found_clash_id" uuid,
	"section_id" uuid,
	"status" text NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"not_before" timestamp with time zone NOT NULL,
	"taken_until" timestamp with time zone,
	"paid_by" uuid,
	"checker" text,
	"model" text,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"ms" integer DEFAULT 0 NOT NULL,
	"misquoted" integer,
	"error" text,
	"enqueued_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "check_entry_kind" CHECK ("kairan"."check_entry"."kind" in ('check', 'combine', 'pass')),
	CONSTRAINT "check_entry_status" CHECK ("kairan"."check_entry"."status" in ('waiting', 'taken', 'done', 'failed')),
	CONSTRAINT "check_entry_checker" CHECK ("kairan"."check_entry"."checker" in ('practice', 'claude')),
	CONSTRAINT "check_entry_combine_step" CHECK ("kairan"."check_entry"."kind" <> 'combine' or "kairan"."check_entry"."section_id" is not null),
	CONSTRAINT "check_entry_changes_cleared" CHECK ("kairan"."check_entry"."status" not in ('done', 'failed') or "kairan"."check_entry"."changes" is null)
);
--> statement-breakpoint
CREATE TABLE "kairan"."finding" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"check_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"submission_id" uuid,
	"section_id" uuid NOT NULL,
	"label" text NOT NULL,
	"practice" boolean DEFAULT false NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "finding_label" CHECK ("kairan"."finding"."label" in ('contradiction', 'wording', 'addition'))
);
--> statement-breakpoint
CREATE TABLE "kairan"."found_clash" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"submission_id" uuid,
	"revision" integer,
	"section_id" uuid NOT NULL,
	"text" text NOT NULL,
	"quote" text NOT NULL,
	"other_submission_id" uuid,
	"other_section_id" uuid NOT NULL,
	"other_text" text NOT NULL,
	"other_quote" text NOT NULL,
	"why" text NOT NULL,
	"practice" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"close_reason" text,
	CONSTRAINT "found_clash_status" CHECK ("kairan"."found_clash"."status" in ('open', 'settled', 'dismissed')),
	CONSTRAINT "found_clash_change_revision" CHECK ("kairan"."found_clash"."submission_id" is null or "kairan"."found_clash"."revision" is not null)
);
--> statement-breakpoint
CREATE TABLE "kairan"."found_clash_side" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clash_id" uuid NOT NULL,
	"account_id" uuid,
	"role" text NOT NULL,
	"answer" text,
	"reason" text,
	"seen" text,
	"answered_at" timestamp with time zone,
	CONSTRAINT "found_clash_side_role" CHECK ("kairan"."found_clash_side"."role" in ('change', 'other')),
	CONSTRAINT "found_clash_side_answer" CHECK ("kairan"."found_clash_side"."answer" in ('kept', 'accepted', 'combined', 'not_a_clash'))
);
--> statement-breakpoint
CREATE TABLE "kairan"."suggestion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"document_id" uuid NOT NULL,
	"submission_id" uuid,
	"section_id" uuid,
	"found_clash_id" uuid,
	"seen" text,
	"base_version" integer,
	"text" text NOT NULL,
	"practice" boolean DEFAULT false NOT NULL,
	"state" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "suggestion_kind" CHECK ("kairan"."suggestion"."kind" in ('wording', 'combined', 'pass')),
	CONSTRAINT "suggestion_state" CHECK ("kairan"."suggestion"."state" in ('offered', 'taken', 'ignored'))
);
--> statement-breakpoint
ALTER TABLE "kairan"."check_entry" ADD CONSTRAINT "check_entry_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."check_entry" ADD CONSTRAINT "check_entry_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."check_entry" ADD CONSTRAINT "check_entry_submission_id_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "kairan"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."check_entry" ADD CONSTRAINT "check_entry_found_clash_id_found_clash_id_fk" FOREIGN KEY ("found_clash_id") REFERENCES "kairan"."found_clash"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."check_entry" ADD CONSTRAINT "check_entry_paid_by_organization_id_fk" FOREIGN KEY ("paid_by") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."finding" ADD CONSTRAINT "finding_check_id_check_entry_id_fk" FOREIGN KEY ("check_id") REFERENCES "kairan"."check_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."finding" ADD CONSTRAINT "finding_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."finding" ADD CONSTRAINT "finding_submission_id_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "kairan"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."found_clash" ADD CONSTRAINT "found_clash_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."found_clash" ADD CONSTRAINT "found_clash_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."found_clash" ADD CONSTRAINT "found_clash_check_id_check_entry_id_fk" FOREIGN KEY ("check_id") REFERENCES "kairan"."check_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."found_clash" ADD CONSTRAINT "found_clash_submission_id_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "kairan"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."found_clash" ADD CONSTRAINT "found_clash_other_submission_id_submission_id_fk" FOREIGN KEY ("other_submission_id") REFERENCES "kairan"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."found_clash_side" ADD CONSTRAINT "found_clash_side_clash_id_found_clash_id_fk" FOREIGN KEY ("clash_id") REFERENCES "kairan"."found_clash"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."found_clash_side" ADD CONSTRAINT "found_clash_side_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."suggestion" ADD CONSTRAINT "suggestion_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."suggestion" ADD CONSTRAINT "suggestion_submission_id_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "kairan"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."suggestion" ADD CONSTRAINT "suggestion_found_clash_id_found_clash_id_fk" FOREIGN KEY ("found_clash_id") REFERENCES "kairan"."found_clash"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_entry_line" ON "kairan"."check_entry" USING btree ("status","not_before");--> statement-breakpoint
CREATE INDEX "check_entry_document" ON "kairan"."check_entry" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "finding_document" ON "kairan"."finding" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "found_clash_document" ON "kairan"."found_clash" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "found_clash_side_account" ON "kairan"."found_clash_side" USING btree ("clash_id","account_id");--> statement-breakpoint
CREATE INDEX "found_clash_side_account_only" ON "kairan"."found_clash_side" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "suggestion_document" ON "kairan"."suggestion" USING btree ("document_id");