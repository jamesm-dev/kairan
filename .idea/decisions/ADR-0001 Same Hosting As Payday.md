---
title: ADR-0001 Same Hosting As Payday
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision]
status: accepted
decision: SvelteKit on Netlify with Supabase Postgres, free plans
supersedes:
superseded_by:
---

# ADR-0001 Same Hosting As Payday

## Context

The spec names a web app and an MCP server and no stack. Deadlines must close on time with nobody on
the site, and the AI check can take longer than a page load. Facts read from the official pages on
2026-12-15:

- Netlify: scheduled functions are "available on all pricing plans", run in UTC, only on published
  deploys, with a 30 second limit. Background functions are available on the Free plan, run up to 15
  minutes, and are retried after one and then two minutes. Ordinary functions run up to 60 seconds.
- Netlify Free: 300 credits a month; 15 per production deploy; 10 per GB-hour of compute.
- Choosing the functions' region needs a Pro plan. The default is `cmh` (US East, Ohio).
- Supabase Free: 500 MB, 5 GB egress, 2 active projects, no automatic backups, and "paused after 1 week
  of inactivity". Pro starts at $25 a month, is not paused, and keeps daily backups for 7 days.

## Options

| Option | Pros | Cons |
|---|---|---|
| Netlify and Supabase, free plans | $0; accounts and patterns already proven in Payday; scheduled and background functions cover deadlines and AI checks | No backups; pauses after a quiet week; no state in memory between requests; region fixed |
| One small always-on server | A plain timer closes deadlines; no cold starts | A monthly bill, and a server to patch |
| Paid Netlify and Supabase | No pausing, daily backups | From $45 a month before anyone uses it |

## Decision

Netlify and Supabase on their free plans. The owner's choice, 2026-12-15. The Supabase project is
created in AWS `us-east-2` (Ohio), beside the functions. Development and tests use PGlite, an
in-process Postgres, so neither needs Docker or a network.

## Consequences

- Nothing may live in memory between requests; limits and locks live in the database.
- Connections go through Supabase's shared pooler in transaction mode, port 6543, with prepared
  statements turned off. Migrations use session mode.
- Tables live in a `kairan` schema, not `public`, so Supabase's data API cannot reach them.
- Payday may already use one of the two free Supabase projects; Kairan would be the second.
- Deploys are made on purpose, not on every push: 20 use the whole monthly allowance.
- Revisit before a real team depends on it: the first thing to pay for is the database, for backups
  and no pausing ([[Safe To Rely On]]).

## Related

- Phase: [[ROADMAP]]
