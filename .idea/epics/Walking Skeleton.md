---
title: Walking Skeleton
created: 2026-12-15
updated: 2026-12-25
tags: [epic, knowing-why]
status: done
theme: Knowing Why
phase: 0
sources: [Append-Only Event Log]
---

# Walking Skeleton

## Outcome

One page of Kairan is served by the real stack, reading one SOP from a real Postgres database, with checks that run on every push and a deploy path that is ready to use.

## Acceptance criteria

- [x] The app starts from `app/` with one command and no outside service, on an in-process Postgres — verified by `pnpm dev` in a fresh clone with no settings, running 28 s after the clone, 2026-12-15 (3 pts) ^tsk-f2f386
- [x] A page shows one seeded SOP and its steps, read from the database by the server — verified by document.e2e.ts on three devices and documents.test.ts, 2026-12-15 (3 pts) ^tsk-2bbf09
- [x] An unchecked database is brought up to date by checked-in migrations, and a failing migration stops the deploy — verified by db.test.ts, and a broken migration refused over a real connection, 2026-12-15 (2 pts) ^tsk-19c4e2
- [x] The events table refuses update and delete at the database level, proven by a test — verified by db.test.ts; removing the protection makes it fail, 2026-12-15 (2 pts) ^tsk-24f813
- [x] Lint, typecheck, unit tests, a browser test and the build run on every push and block a red one — verified by GitHub's app workflow on every push and pull request, green on develop (runs 49602870272 and 49605220720), and the pre-push hook refusing a red push; GitHub cannot require checks on this private repository's plan, 2026-12-16; from 2026-12-17 the pre-push hook alone, as ADR-0025 removed GitHub's workflows; from 2026-12-18 GitHub checks pull requests that change the app again (ADR-0027), and its runs start since the repository went public on 2026-12-24; a public repository can require them, which is the owner's choice (3 pts) ^tsk-1f1f76
- [x] A scheduled function and a background function are built beside the app, and each records that it ran — verified by jobs.test.ts and functions.test.ts, and Netlify's packager lists both beside the site, 2026-12-15 (3 pts) ^tsk-b7262a
- [x] The performance budget is measured locally, and a script repeats the measurement against any address — verified by `pnpm perf`, numbers in SPECS, 2026-12-15 (2 pts) ^tsk-e09d3d

## Approach

Scaffold SvelteKit with its own tool into `app/`, Drizzle over Postgres (PGlite locally), the Netlify adapter, and two extra Netlify functions. No accounts, no editor, no AI.

## Dependencies

- None. It can start first.

> [!warning] Risks
> - The extra functions do not deploy beside the SvelteKit one: the build output has no scheduled function listed.
> - Windows-only breakage: CI on Linux fails where local passes.
> - Linux-only breakage, since ADR-0025 took the checks off GitHub on 2026-12-17: every check runs on Windows, and Netlify builds on Linux, so such a fault shows at the first deploy. ADR-0027 brings Linux checks back for pull requests that change the app. They run since the repository went public on 2026-12-24, and their first runs found two such faults: a false alarm in a unit test, fixed in #79, and a Dashboard date that WebKit on Linux wrote with a comma, fixed in #80.

## Related

- Theme: [[Knowing Why]]
- From: [[Append-Only Event Log]]
- Phase: 0, in [[ROADMAP]]
