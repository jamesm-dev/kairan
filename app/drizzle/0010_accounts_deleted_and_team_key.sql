CREATE TABLE "kairan"."team_key" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"sealed" text NOT NULL,
	"last_four" text NOT NULL,
	"set_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kairan"."account" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "kairan"."team_key" ADD CONSTRAINT "team_key_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;