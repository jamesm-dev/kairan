CREATE TABLE "kairan"."submission" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"status" text NOT NULL,
	"base_version" integer NOT NULL,
	"text" text,
	"reason" text NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"revised_at" timestamp with time zone,
	"revision_reason" text,
	"renumbered" integer DEFAULT 0 NOT NULL,
	"out_at" timestamp with time zone,
	"deadline" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"back_why" text,
	"handled_at" timestamp with time zone,
	CONSTRAINT "submission_status" CHECK ("kairan"."submission"."status" in ('waiting', 'agreed', 'back')),
	CONSTRAINT "submission_out" CHECK (("kairan"."submission"."out_at" is null) = ("kairan"."submission"."deadline" is null))
);
--> statement-breakpoint
CREATE TABLE "kairan"."submission_answer" (
	"submission_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"answer" text,
	"reason" text,
	"answered_at" timestamp with time zone,
	"left_out" boolean DEFAULT false NOT NULL,
	CONSTRAINT "submission_answer_submission_id_account_id_pk" PRIMARY KEY("submission_id","account_id"),
	CONSTRAINT "submission_answer_kind" CHECK ("kairan"."submission_answer"."answer" in ('agree', 'object')),
	CONSTRAINT "submission_answer_reason" CHECK ("kairan"."submission_answer"."answer" is distinct from 'object' or "kairan"."submission_answer"."reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "kairan"."submission_step" (
	"submission_id" uuid NOT NULL,
	"place" integer NOT NULL,
	"kind" text NOT NULL,
	"section_id" uuid NOT NULL,
	"before" text,
	"after" text,
	"words" text,
	"own_number" boolean DEFAULT false NOT NULL,
	"after_id" uuid,
	"from_place" integer,
	"to_place" integer,
	CONSTRAINT "submission_step_submission_id_place_pk" PRIMARY KEY("submission_id","place"),
	CONSTRAINT "submission_step_kind" CHECK ("kairan"."submission_step"."kind" in ('edited', 'added', 'removed', 'moved'))
);
--> statement-breakpoint
ALTER TABLE "kairan"."department" ADD COLUMN "gated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD COLUMN "round_every_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD COLUMN "answer_hours" integer DEFAULT 48 NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."draft" ADD COLUMN "submission_id" uuid;--> statement-breakpoint
ALTER TABLE "kairan"."event" ADD COLUMN "submission_id" uuid;--> statement-breakpoint
ALTER TABLE "kairan"."organization" ADD COLUMN "gated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."submission" ADD CONSTRAINT "submission_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."submission" ADD CONSTRAINT "submission_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."submission" ADD CONSTRAINT "submission_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."submission_answer" ADD CONSTRAINT "submission_answer_submission_id_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "kairan"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."submission_answer" ADD CONSTRAINT "submission_answer_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."submission_step" ADD CONSTRAINT "submission_step_submission_id_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "kairan"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submission_document" ON "kairan"."submission" USING btree ("document_id","out_at");--> statement-breakpoint
CREATE INDEX "submission_waiting" ON "kairan"."submission" USING btree ("document_id","deadline") WHERE "kairan"."submission"."status" = 'waiting';--> statement-breakpoint
CREATE INDEX "submission_back" ON "kairan"."submission" USING btree ("account_id","document_id") WHERE "kairan"."submission"."status" = 'back' and "kairan"."submission"."handled_at" is null;--> statement-breakpoint
CREATE INDEX "submission_answer_account" ON "kairan"."submission_answer" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "kairan"."draft" ADD CONSTRAINT "draft_submission_id_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "kairan"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."event" ADD CONSTRAINT "event_submission_id_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "kairan"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_old_title" ON "kairan"."event" USING btree ("organization_id",lower("before"),"id") WHERE "kairan"."event"."type" = 'document.renamed';--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD CONSTRAINT "document_round_hours" CHECK ("kairan"."document"."round_every_hours" >= 0 and "kairan"."document"."answer_hours" > 0);