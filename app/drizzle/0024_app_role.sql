-- The role the app runs as once published (ADR-0050): it reads and changes the app's tables, and it may only add
-- to the record. It owns nothing, so it cannot turn off the record's trigger, change a table or drop one: the
-- record stays append-only for the app itself, not only for code that keeps to `record()`. NOLOGIN: the login the
-- site connects with is made at go-live, as a member of this role (README, "Going live").
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kairan_app') THEN
		CREATE ROLE kairan_app NOLOGIN;
	END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "kairan" TO kairan_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "kairan" TO kairan_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "kairan"."event" FROM kairan_app;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "kairan" TO kairan_app;
--> statement-breakpoint
-- Tables and sequences a later migration makes get the same, from the role that runs the migrations.
ALTER DEFAULT PRIVILEGES IN SCHEMA "kairan" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kairan_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA "kairan" GRANT USAGE, SELECT ON SEQUENCES TO kairan_app;
