CREATE TABLE "kairan"."agent_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"fingerprint" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"withdrawn_at" timestamp with time zone,
	"marker" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "agent_token_fingerprint_unique" UNIQUE("fingerprint"),
	CONSTRAINT "agent_token_name_length" CHECK (char_length("kairan"."agent_token"."name") between 1 and 60),
	CONSTRAINT "agent_token_fingerprint" CHECK ("kairan"."agent_token"."fingerprint" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "kairan"."email_outbox" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kairan"."email_outbox_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"to_address" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"link" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kairan"."notice" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kairan"."notice_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"event_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"needs_you" boolean NOT NULL,
	"submission_id" uuid,
	"deadline" timestamp with time zone,
	"live" boolean DEFAULT true NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"read_at" timestamp with time zone,
	"picked_up_at" timestamp with time zone,
	"emailed_at" timestamp with time zone,
	"summarised_at" timestamp with time zone,
	CONSTRAINT "notice_kind" CHECK ("kairan"."notice"."kind" in ('needs_answer', 'clash_with_yours', 'objected_to_yours', 'returned_to_you', 'owner_edit', 'official', 'submitted', 'answered', 'clash', 'document', 'update'))
);
--> statement-breakpoint
CREATE TABLE "kairan"."notice_setting" (
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"daily" boolean DEFAULT false NOT NULL,
	"email" boolean DEFAULT true NOT NULL,
	CONSTRAINT "notice_setting_account_id_kind_pk" PRIMARY KEY("account_id","kind"),
	CONSTRAINT "notice_setting_kind" CHECK ("kairan"."notice_setting"."kind" in ('needs_answer', 'clash_with_yours', 'objected_to_yours', 'returned_to_you', 'owner_edit', 'official', 'submitted', 'answered', 'clash', 'document', 'update')),
	CONSTRAINT "notice_setting_live" CHECK (not "kairan"."notice_setting"."daily" or "kairan"."notice_setting"."kind" not in ('needs_answer', 'clash_with_yours')),
	CONSTRAINT "notice_setting_email" CHECK ("kairan"."notice_setting"."email" or "kairan"."notice_setting"."kind" <> 'needs_answer')
);
--> statement-breakpoint
CREATE TABLE "kairan"."reminder_sent" (
	"account_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"deadline" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "reminder_sent_account_id_document_id_deadline_pk" PRIMARY KEY("account_id","document_id","deadline")
);
--> statement-breakpoint
ALTER TABLE "kairan"."event" ADD COLUMN "agent_name" text;--> statement-breakpoint
ALTER TABLE "kairan"."event" ADD COLUMN "evidence" text;--> statement-breakpoint
ALTER TABLE "kairan"."agent_token" ADD CONSTRAINT "agent_token_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."notice" ADD CONSTRAINT "notice_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."notice" ADD CONSTRAINT "notice_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."notice" ADD CONSTRAINT "notice_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."notice_setting" ADD CONSTRAINT "notice_setting_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."reminder_sent" ADD CONSTRAINT "reminder_sent_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."reminder_sent" ADD CONSTRAINT "reminder_sent_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_token_account" ON "kairan"."agent_token" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_token_name" ON "kairan"."agent_token" USING btree ("account_id",lower("name")) WHERE "kairan"."agent_token"."withdrawn_at" is null;--> statement-breakpoint
CREATE INDEX "notice_account" ON "kairan"."notice" USING btree ("account_id","id");--> statement-breakpoint
CREATE INDEX "notice_document" ON "kairan"."notice" USING btree ("document_id");--> statement-breakpoint
ALTER TABLE "kairan"."event" ADD CONSTRAINT "event_via_agent" CHECK ("kairan"."event"."via_agent" = ("kairan"."event"."agent_name" is not null) and ("kairan"."event"."evidence" is null or "kairan"."event"."via_agent"));