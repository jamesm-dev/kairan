-- A team's key now says which company it is from (ADR-0022). Every key saved before was Anthropic's, the
-- only choice there was: the default names them, then goes, so that every new key says its company.
ALTER TABLE "kairan"."team_key" ADD COLUMN "provider" text DEFAULT 'anthropic' NOT NULL;--> statement-breakpoint
ALTER TABLE "kairan"."team_key" ALTER COLUMN "provider" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "kairan"."team_key" ADD CONSTRAINT "team_key_provider" CHECK ("kairan"."team_key"."provider" in ('anthropic', 'openai', 'google', 'mistral', 'xai', 'deepseek'));
