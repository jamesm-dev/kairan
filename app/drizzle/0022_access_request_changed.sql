ALTER TABLE "kairan"."access_request" ADD COLUMN "changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "kairan"."access_request" ADD CONSTRAINT "access_request_link_expiry" CHECK (("kairan"."access_request"."link_hash" is null) = ("kairan"."access_request"."link_expires_at" is null));--> statement-breakpoint
-- A link being added locks its document first (ADR-0044), so a link and a move of the same document into a team
-- cannot both pass at the same moment: the second waits for the first, then sees it.
CREATE OR REPLACE FUNCTION "kairan"."refuse_team_document_link"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM 1 FROM "kairan"."document" WHERE "id" = NEW."document_id" FOR SHARE;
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
