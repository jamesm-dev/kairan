CREATE SCHEMA "kairan";
--> statement-breakpoint
CREATE TABLE "kairan"."document" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kairan"."event" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kairan"."event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"document_id" uuid NOT NULL,
	"section_id" uuid,
	"type" text NOT NULL,
	"actor_label" text NOT NULL,
	"via_agent" boolean DEFAULT false NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"before" text,
	"after" text,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "kairan"."job_run" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "kairan"."job_run_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "kairan"."section" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "section_kind" CHECK ("kairan"."section"."kind" in ('heading', 'step'))
);
--> statement-breakpoint
ALTER TABLE "kairan"."event" ADD CONSTRAINT "event_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."section" ADD CONSTRAINT "section_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_document" ON "kairan"."event" USING btree ("document_id","id");--> statement-breakpoint
CREATE INDEX "job_run_job_started" ON "kairan"."job_run" USING btree ("job","started_at");--> statement-breakpoint
CREATE INDEX "section_document_position" ON "kairan"."section" USING btree ("document_id","position");