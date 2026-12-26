---
title: PROGRESS
created: 2026-12-15
updated: 2026-12-26
tags: [progress, management]
status: active
---

# PROGRESS

**Phase 0 - Walking skeleton:** 8/11 tasks, 5 of 9 exit criteria met
**Readiness:** 4 of 7 gates met. Open: Exit criteria, Tasks, Deploy path

Dashboard: /management, dev only

| Phase | Goal | Tasks | Status |
|---|---|---|---|
| 0 | Walking skeleton | 8/11 | in-progress |
| 1 | Agree on one SOP | 79/79 | verified |
| 2 | Settle clashes | 13/16 | in-progress |
| 3 | Agents join in | 29/32 | in-progress |
| 4 | Owners and upkeep | 11/11 | verified |
| 5 | Ready for a real team | 24/25 | in-progress |
| 6 | Ready for a large organization | 0/28 | planned |

## Deployment readiness — Phase 0

- [ ] **Exit criteria** — 5 of 9 met, 3 at release, 1 open: the model scores
- [ ] **Tasks** — 3 tasks wait for the owner
- [x] **Tests** — 2,210 unit and 644 browser tests ran on the owner's laptop at 3aa208b, the push of #82, 2026-12-26: every unit test and 583 browser tests passed, 61 skipped, none failed. GitHub checks pull requests that change the app (ADR-0027), and its runs start since the repository went public on 2026-12-24, at no cost. Each one from #73 to #79 failed on a fault only Linux shows: a false alarm in the unit test that keeps the scheduled job light, fixed in #79, and a Dashboard date written with a comma, fixed in #80. GitHub's first run for #82 got a machine about twice as slow and was cut off at its 30-minute limit, after one iPhone sign-in test failed there for a reason not yet known; its re-run passed every step in 26 minutes (run 51856350983)
- [x] **Checks** — lint, types, the build and the Netlify check pass on the owner's laptop at 3aa208b, the push of #82, 2026-12-26, and in GitHub's re-run for #82 on Linux (run 51856350983)
- [x] **Pull requests** — none open against Phase 0's epics
- [x] **Risks** — no critical item, 1 warning
- [ ] **Deploy path** — never deployed

## Phase 0 — Walking skeleton

- [x] One command in `app/` starts the app with no outside service, and a page shows an SOP read from the database. — 2026-12-15, `pnpm dev` in a fresh clone and document.e2e.ts
- [x] Lint, typecheck, unit tests, a browser test and the build pass locally and in CI. — 2026-12-16, GitHub's app workflow green on develop (run 49602870272) and the pre-push checks; GitHub's workflows removed on 2026-12-17 (ADR-0025), so this rests on the pre-push checks alone; GitHub checks pull requests that change the app again from 2026-12-18 (ADR-0027); its runs start since the repository went public on 2026-12-24; each one from #73 to #79 failed on a fault only Linux shows, fixed in #79 and #80, and #80's run passed (run 51687932111)
- [x] A fresh copy goes from clone to running in under 15 minutes by following the README. — 2026-12-15, 28 s with an empty package store; not yet tried by another person
- [x] The events table refuses edits and deletes, proven by a test. — 2026-12-15, db.test.ts
- [ ] An ADR records the mediator model and its scores against the quality bar, or what changes because none met it.
- [x] The performance budget that can be measured locally is recorded in SPECS. — 2026-12-15, `pnpm perf`
- [ ] It is deployed and reachable — at release
- [ ] The scheduled function is seen to run by itself on the live site — at release
- [ ] The performance budget is measured on the live site from a phone — at release

What remains: the model scores, which wait for the owner, and the release.

## Phase 1 — Agree on one SOP

- [x] A browser test plays three people from sign-up to an official SOP, with one agreeing, one objecting and one silent. — 2026-12-19, three-people.e2e.ts (Ana agrees, Ben objects, Cara never answers; the deadline passes on a moved clock and it is official), 81356d6
- [x] A round closes at its deadline with nobody on the site, proven with a controlled clock. — 2026-12-17, server/rounds/rounds.test.ts (the scheduled tick on a controlled clock)
- [x] No person can read another's draft or a document they were not added to, proven across every route. — 2026-12-16, access.e2e.ts, routes.test.ts and editor.test.ts
- [x] A document in a department is open only to that department, the people it was shared with and the team owner, each with exactly the permissions their roles give, proven by a test per path. — 2026-12-16, access.test.ts (a table of cases) and access.e2e.ts
- [x] Any document downloads as Markdown, HTML, PDF and Word, and a team's zip opens in Obsidian with every link resolving, proven by a test. — 2026-12-19, download.test.ts and downloads.e2e.ts (four formats), vault.test.ts (each zip unpacked: every link resolves to one file, names unique, frontmatter parses) and vault.e2e.ts, 03632db
- [x] Selecting a line shows its author, answers, silent answers and reason. — 2026-12-19, line.test.ts and line-record.e2e.ts (a tap, the keyboard and no scripts), 03632db
- [x] The performance budget still holds with 100 steps, 20 members and 5,000 events. — 2026-12-19, pnpm perf on this computer with 100 steps, 20 members and 5,000 events: server p95 76.4 ms of 200, readable on a slow-4G phone in 1.24 s of 2.5, 79.6 KB of scripts of 80, 03632db

Verified on this computer on 2026-12-19: every task done and every exit criterion met. What remains is the release. Migration 0013 is on Supabase since 2026-12-21.

## Phase 2 — Settle clashes

- [ ] The spec's own demo works with the real model: three onboarding SOPs, and day 1 against day 3 is caught and settled.
- [ ] The mediator's scores on the labelled set still meet the bar, run through the app's own code.
- [x] With the AI switched off, everything from Phase 1 still works and says what was not checked. — verified by ai-off.e2e.ts (with the checker off a change is sent, answered and made official, and each change says it was not checked), choose.test.ts and worker.test.ts (off: nothing taken, nothing held), 4f60b64, 4f49039 and b147d35, 2026-12-19
- [x] No test or code path lets the mediator change official text or answer for a person. — verified by boundary.test.ts (the checker's code imports no database, record, editor or rounds; a hostile checker leaves sections, changes and answers as they were), found.test.ts and findings.test.ts (its advice only ever opens a draft or a proposal, and every answer is a person's), 4f49039 and b02b47a, 2026-12-19
- [x] An unresolved clash shows both versions to every reader. — verified by found.test.ts (both versions to every reader), clashes.test.ts (same-step clashes) and clash-check.e2e.ts (an approver on neither side sees both, the lines marked in place), b02b47a and b147d35, 2026-12-19

Built on 2026-12-19 and merged into develop in #48, with the free practice checker. What remains: the spec's demo with the real model and the scores on the labelled set, each a paid run that waits for the owner's yes, then the release. Migration 0014 is on Supabase since 2026-12-21.

## Phase 3 — Agents join in

- [ ] Claude Code connects with a token, reads an SOP, drafts, submits, and answers when its person says so.
- [x] One scenario run through the web and through the tools leaves the same events, apart from "via agent". — verified by parity.test.ts, 916ab15, 2026-12-19
- [x] A withdrawn token stops working on the next request. — verified by handler.test.ts (the key looked up in the database on every request) and agent-tokens.e2e.ts (a withdrawn key refused on its next call), a97b20a, 2026-12-19
- [x] A decision is recorded on how the Claude app connects. — verified by ADR-0033 (proposed until one check with the Claude app on the published site), 89d3690, 2026-12-19
- [ ] Ben's assistant submits a change, and Ana's open Claude Code session tells her within seconds that it needs her answer.
- [ ] Someone with no assistant or page open gets an email about a change that needs them within 30 minutes.

Built on 2026-12-19 and merged into develop in #50, with stand-ins for the outside services: a scripted assistant over a real server, an in-process live signal and an outbox page for email. What remains needs the owner: one run inside Claude Code itself, the Supabase test for published live signals, and an email service; then the release. Migrations 0015 and 0016 are on Supabase since 2026-12-21.

## Phase 4 — Owners and upkeep

- [x] On a gated document nothing becomes official without the owner, proven across the web and the tools. — verified by rounds/owner.test.ts (every path waits for the owner), owner-signoff.e2e.ts and parity-owner.test.ts (one signed-off scenario through the pages and through the tools leaves the same events, apart from "via agent"), f255c7a, 27c354c and 99270b1, 2026-12-20
- [x] Every override has a reason, and everyone involved can see it. — verified by override.test.ts (refused without a reason; every reader sees it in History), upkeep.test.ts (the author, those asked and the owner are told) and owner-signoff.e2e.ts, e726722 and 99270b1, 2026-12-20
- [x] Reopening a line shows its record before it accepts a reason. — verified by reopen.test.ts, reopen.e2e.ts, tools.test.ts (`request_reopen`) and owners-demo.e2e.ts, 0e6282b, 27c354c and 770b03c, 2026-12-20
- [x] A section past its freshness window asks one person, and their answer is in the record. — verified by freshness/index.test.ts, freshness.e2e.ts, upkeep-record.test.ts and owners-demo.e2e.ts, 9dc6aaf, a887a9b and 770b03c, 2026-12-20
- [x] A draft on changed text cannot overwrite the newer version without saying so. — verified by since.test.ts and draft-since.e2e.ts, 2633fbb, 2026-12-20

Built on 2026-12-20 and merged into develop in #52: every task done and every exit criterion met on this computer, with the demo people. What remains is the release. Migrations 0017 and 0018 are on Supabase since 2026-12-21.

## Phase 5 — Ready for a real team

- [x] A full copy downloads, and restoring it into an empty database gives the same documents and record. — verified by backup.test.ts (the team owner's signed zip holds exactly the team's rows and no secret; restored into an empty database, every row is back and the pages read the same), columns.test.ts and backup.e2e.ts, ac82722, 56f2408 and 62d3d42, 2026-12-20
- [x] The security review has no open serious finding. — verified by [[ADR-0042 The Phase 5 Security Review]] (the whole app audited at 711e2bc; the one serious finding and both moderate ones fixed, each with a test that failed before: worker.cost.test.ts, audit-accounts.test.ts, limit.test.ts), 7402ba2, cda4fed and 443ae7d, 2026-12-20; reviewed again before release, at 3fe5fe0, in [[ADR-0049 The Pre-Release Security Review]]: no serious finding, the moderate and low ones fixed, each with its test, 98493df, 2026-12-24
- [ ] An organization runs the mediator on its own key, on a model that met the bar.
- [x] A monthly cost cap pauses checks and says so. — verified by costs.test.ts (the team cap and Kairan's ceilings hold new checks, passed by at most one batch, and the waiting ones run when the month turns or a limit is raised) and costs.e2e.ts (a low limit holds the check and its page says why; raising it lets the check run), 6a52a63, 2026-12-20
- [x] Only someone invited or approved is in a team; anyone else's account reaches only its own documents and their links, and Google and GitHub sign in under the same rules. — verified by access-requests.e2e.ts (asked, approved, and the link starts the team, once), solo.e2e.ts (a plain sign-up has no team, no Team page and no checks, and keeps its documents apart after joining one), public-link.e2e.ts, sign-in-providers.e2e.ts (a first Google sign-in is a solo account; an existing address is never joined by itself) and access.e2e.ts (every route, by these rules), with solo-routes.test.ts, editor/solo.test.ts, links.test.ts, sign-in.test.ts and mcp/tools.test.ts, 3af5b58, 0f2ba2d and c10b288, 2026-12-21
- [ ] One team runs a real SOP for 30 days, and at least half its members open the decision record — at release

Built on 2026-12-20 and merged into develop in #54: a full copy and its restore, the monthly cap and the Costs page, access reset links, the privacy page, the team's own AI key and the security review with its fixes. On 2026-12-21 the owner added invite-only teams, solo accounts with public read-only links, and Google and GitHub sign-in; they are built and merged into develop in #57, with Resend email and an OpenAI adapter, all on this computer with the demo people and a stand-in for Google and GitHub. What remains: a paid scoring run on the held-back set, so a model can be offered for a team's own key (it waits for the owner's yes); the Resend account and domain and the Google and GitHub apps, which only the owner can make; and the month with a real team, at release. Migrations 0019 to 0022 are on Supabase since 2026-12-21. On 2026-12-24 a second security review, before release, fixed what it found (ADR-0049); its migrations 0023 and 0024 are not on Supabase yet and wait for the owner's yes, and the app switches to its own database login at go-live (ADR-0050).

## Phase 6 — Ready for a large organization

- [ ] A team owner exports a year of the team's record and security events, and every sign-in and access change is in it.
- [ ] A team that requires two-step sign-in has no member who reaches its documents without it.
- [ ] A company signs its people in through its own identity provider, and a person it removes loses access at once.
- [ ] A team outlives its owner: ownership moves to another member, and the team can be closed with a final copy.
- [ ] A vulnerability can be reported by a published route, and a monthly restore test has passed.
- [ ] One company's security review approves Kairan — at release

Planned on 2026-12-24, after the release, at the owner's request: five epics for what a large organization's security review asks for (ADR-0049). Nothing is built yet.
