CREATE TABLE "kairan"."access_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"team_name" text NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"link_hash" text,
	"link_expires_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"organization_id" uuid,
	CONSTRAINT "access_request_status" CHECK ("kairan"."access_request"."status" in ('waiting', 'approved', 'declined')),
	CONSTRAINT "access_request_decided" CHECK (("kairan"."access_request"."status" = 'waiting') = ("kairan"."access_request"."decided_at" is null)),
	CONSTRAINT "access_request_link" CHECK ("kairan"."access_request"."link_hash" is null or "kairan"."access_request"."status" = 'approved'),
	CONSTRAINT "access_request_used" CHECK ("kairan"."access_request"."used_at" is null or "kairan"."access_request"."organization_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "kairan"."document_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"made_at" timestamp with time zone NOT NULL,
	"stopped_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "kairan"."sign_in_link" (
	"provider" text NOT NULL,
	"subject" text NOT NULL,
	"account_id" uuid NOT NULL,
	"email" text NOT NULL,
	"linked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sign_in_link_provider_subject_pk" PRIMARY KEY("provider","subject"),
	CONSTRAINT "sign_in_link_provider" CHECK ("kairan"."sign_in_link"."provider" in ('google', 'github'))
);
--> statement-breakpoint
ALTER TABLE "kairan"."account" ADD COLUMN "site_admin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."access_request" ADD CONSTRAINT "access_request_decided_by_account_id_fk" FOREIGN KEY ("decided_by") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."access_request" ADD CONSTRAINT "access_request_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "kairan"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."document_link" ADD CONSTRAINT "document_link_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."sign_in_link" ADD CONSTRAINT "sign_in_link_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_request_email" ON "kairan"."access_request" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "access_request_one_waiting" ON "kairan"."access_request" USING btree ("email") WHERE "kairan"."access_request"."status" = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "access_request_link" ON "kairan"."access_request" USING btree ("link_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "document_link_token" ON "kairan"."document_link" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "document_link_one_live" ON "kairan"."document_link" USING btree ("document_id") WHERE "kairan"."document_link"."stopped_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "sign_in_link_account" ON "kairan"."sign_in_link" USING btree ("account_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "document_solo_title" ON "kairan"."document" USING btree ("owner_account_id",lower("title")) WHERE "kairan"."document"."organization_id" is null and "kairan"."document"."owner_account_id" is not null;--> statement-breakpoint
-- A public link is only ever for a solo document (ADR-0044): no team, and an owner. The app never asks for one on
-- a team's document; this makes the database refuse even if some code ever tried, and the same when a linked
-- document's team or owner is changed.
CREATE FUNCTION "kairan"."refuse_team_document_link"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM "kairan"."document" d
		WHERE d."id" = NEW."document_id" AND (d."organization_id" IS NOT NULL OR d."owner_account_id" IS NULL)
	) THEN
		RAISE EXCEPTION 'kairan.document_link is only for a solo document'
			USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "document_link_solo_only" BEFORE INSERT OR UPDATE ON "kairan"."document_link"
	FOR EACH ROW EXECUTE FUNCTION "kairan"."refuse_team_document_link"();
--> statement-breakpoint
CREATE FUNCTION "kairan"."refuse_linked_document_into_team"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF (NEW."organization_id" IS NOT NULL OR NEW."owner_account_id" IS NULL)
		AND EXISTS (SELECT 1 FROM "kairan"."document_link" l WHERE l."document_id" = NEW."id" AND l."stopped_at" IS NULL)
	THEN
		RAISE EXCEPTION 'a document with a live public link must stay a solo document'
			USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "document_link_stays_solo" BEFORE UPDATE OF "organization_id", "owner_account_id" ON "kairan"."document"
	FOR EACH ROW EXECUTE FUNCTION "kairan"."refuse_linked_document_into_team"();
