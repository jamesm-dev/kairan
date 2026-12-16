ALTER TABLE "kairan"."submission" ADD COLUMN "held_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "kairan"."submission_step" ADD COLUMN "makes" text;--> statement-breakpoint
ALTER TABLE "kairan"."submission_step" ADD COLUMN "replaces" uuid;--> statement-breakpoint
ALTER TABLE "kairan"."submission_step" ADD COLUMN "kept_against" text;