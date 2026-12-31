CREATE TABLE "kairan"."draft" (
	"document_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"base_version" integer NOT NULL,
	"text" text NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "draft_document_id_account_id_pk" PRIMARY KEY("document_id","account_id")
);
--> statement-breakpoint
ALTER TABLE "kairan"."section" DROP CONSTRAINT "section_kind";--> statement-breakpoint
-- A document's text is now its blocks' exact Markdown. Rewrite the old plain-text headings and steps so that,
-- joined in position order, they equal fromSections() (src/lib/documents/markdown/convert.ts) exactly: a
-- heading becomes "## text" and a step "n. text" (n counting through the document), with leading block
-- markers escaped. The blank line before a heading belongs to the block before it, as splitBlocks cuts it.
CREATE FUNCTION "kairan"."md_plain"(t text, is_heading boolean) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $fn$
BEGIN
	t := btrim(regexp_replace(t, '\s*[\r\n]+\s*', ' ', 'g'), E' \t\n\r\f\v');
	IF t ~ '^#{1,6}(\s|$)' AND NOT is_heading THEN
		t := '\' || t;
	ELSIF t ~ '^[-+*](\s|$)' OR t ~ '^[-*_=](\s*[-*_=]){2,}\s*$' THEN
		t := '\' || t;
	ELSIF t ~ '^\d{1,9}[.)](\s|$)' THEN
		t := regexp_replace(t, '^(\d+)([.)])', '\1\\\2');
	ELSIF t ~ '^>' OR t ~ '^(```|~~~)' OR t ~ '^\[[ xX]\](\s|$)' THEN
		t := '\' || t;
	END IF;
	IF is_heading THEN
		t := regexp_replace(t, '(\s)(#+)$', '\1\\\2');
	END IF;
	RETURN t;
END
$fn$;--> statement-breakpoint
UPDATE "kairan"."section" AS s SET "text" = c."converted"
FROM (
	SELECT "id",
		CASE "kind"
			WHEN 'heading' THEN '## ' || "kairan"."md_plain"("text", true) || E'\n\n'
			ELSE (count(*) FILTER (WHERE "kind" = 'step') OVER w)::text || '. ' || "kairan"."md_plain"("text", false) || E'\n'
		END
		|| CASE WHEN lead("kind") OVER w = 'heading' THEN E'\n' ELSE '' END AS "converted"
	FROM "kairan"."section"
	WINDOW w AS (PARTITION BY "document_id" ORDER BY "position", "id")
) AS c
WHERE s."id" = c."id";--> statement-breakpoint
DROP FUNCTION "kairan"."md_plain"(text, boolean);--> statement-breakpoint
INSERT INTO "kairan"."event" ("document_id", "organization_id", "type", "actor_label", "via_agent", "at", "before", "after", "reason")
SELECT "id", "organization_id", 'document.converted', 'Kairan', false, now(), NULL, NULL, 'Rewritten as Markdown.' FROM "kairan"."document";--> statement-breakpoint
-- A team never holds two documents with one title (ignoring case): the later one gets " (2)", " (3)"...,
-- the lowest number whose title is free in that team (ignoring case, and counting names given in this same
-- pass because each rename is written before the next is looked at). Each rename has its own event.
DO $do$
DECLARE
	r record;
	n integer;
	candidate text;
BEGIN
	FOR r IN
		SELECT d."id", d."organization_id", d."title"
		FROM "kairan"."document" d
		JOIN (
			SELECT "id", row_number() OVER (PARTITION BY "organization_id", lower("title") ORDER BY "created_at", "id") AS "n"
			FROM "kairan"."document" WHERE "organization_id" IS NOT NULL
		) AS x ON x."id" = d."id"
		WHERE x."n" > 1
		ORDER BY d."created_at", d."id"
	LOOP
		n := 2;
		LOOP
			candidate := r."title" || ' (' || n || ')';
			EXIT WHEN NOT EXISTS (
				SELECT 1 FROM "kairan"."document" o
				WHERE o."organization_id" = r."organization_id" AND lower(o."title") = lower(candidate) AND o."id" <> r."id"
			);
			n := n + 1;
		END LOOP;
		UPDATE "kairan"."document" SET "title" = candidate WHERE "id" = r."id";
		INSERT INTO "kairan"."event" ("document_id", "organization_id", "type", "actor_label", "via_agent", "at", "before", "after", "reason")
		VALUES (r."id", r."organization_id", 'document.renamed', 'Kairan', false, now(), r."title", candidate, 'Another document in the team had the same title.');
	END LOOP;
END
$do$;--> statement-breakpoint
ALTER TABLE "kairan"."document" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."draft" ADD CONSTRAINT "draft_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "kairan"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kairan"."draft" ADD CONSTRAINT "draft_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "kairan"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_team_title" ON "kairan"."document" USING btree ("organization_id",lower("title")) WHERE "kairan"."document"."organization_id" is not null;--> statement-breakpoint
ALTER TABLE "kairan"."section" ADD CONSTRAINT "section_kind" CHECK ("kairan"."section"."kind" in ('heading', 'step', 'paragraph', 'code', 'quote', 'callout', 'table', 'rule'));