ALTER TABLE "kairan"."account" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
-- An account already linked to a provider whose checked email is the account's own was shown to own it then
-- (ADR-0049 rule 4): from its earliest such link. Every other account stays null until a provider shows it.
UPDATE "kairan"."account" AS a
SET "email_verified_at" = l."first"
FROM (
	SELECT s."account_id", min(s."linked_at") AS "first"
	FROM "kairan"."sign_in_link" s
	JOIN "kairan"."account" o ON o."id" = s."account_id" AND o."email" = s."email"
	GROUP BY s."account_id"
) AS l
WHERE a."id" = l."account_id";
