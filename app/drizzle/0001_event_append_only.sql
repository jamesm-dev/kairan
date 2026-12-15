-- The record of why is append-only for everyone, owners and admins included (ADR-0005). The app has
-- no code that edits it; this makes the database refuse even if some code ever tried.
CREATE FUNCTION "kairan"."refuse_event_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'kairan.event is append-only: % refused', TG_OP
		USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "event_append_only" BEFORE UPDATE OR DELETE ON "kairan"."event"
	FOR EACH ROW EXECUTE FUNCTION "kairan"."refuse_event_change"();
--> statement-breakpoint
CREATE TRIGGER "event_no_truncate" BEFORE TRUNCATE ON "kairan"."event"
	FOR EACH STATEMENT EXECUTE FUNCTION "kairan"."refuse_event_change"();
