---
title: PROGRESS
created: 2026-12-15
updated: 2026-12-19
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
| 1 | Agree on one SOP | 76/76 | verified |
| 2 | Settle clashes | 0/16 | planned |
| 3 | Agents join in | 0/29 | planned |
| 4 | Owners and upkeep | 0/11 | planned |
| 5 | Ready for a real team | 1/10 | planned |

## Deployment readiness — Phase 0

- [ ] **Exit criteria** — 5 of 9 met, 3 at release, 1 open: the model scores
- [ ] **Tasks** — 3 tasks wait for the owner
- [x] **Tests** — 817 unit and 358 browser tests (53 skipped) ran on the owner's laptop on the Phase 1 code of 03632db, 2026-12-19. All passed but two browser tests that failed only beside the others: a long role name covered a button on a phone, fixed in 255ac00, and a test's own server took 43 s to start where its setup allowed 30, now given longer; both pass in a full laptop run. The clash checker's Phase 2 tests, unfinished beside it, are left out. GitHub checks pull requests that change the app (ADR-0027) but has run none yet: the account's billing hold stops every job
- [x] **Checks** — lint, types, the build and the Netlify check pass on the owner's laptop for the Phase 1 code of 03632db, 2026-12-19
- [x] **Pull requests** — none open against Phase 0's epics
- [x] **Risks** — no critical item, 1 warning
- [ ] **Deploy path** — never deployed

## Phase 0 — Walking skeleton

- [x] One command in `app/` starts the app with no outside service, and a page shows an SOP read from the database. — 2026-12-15, `pnpm dev` in a fresh clone and document.e2e.ts
- [x] Lint, typecheck, unit tests, a browser test and the build pass locally and in CI. — 2026-12-16, GitHub's app workflow green on develop (run 49602870272) and the pre-push checks; GitHub's workflows removed on 2026-12-17 (ADR-0025), so this rests on the pre-push checks alone; GitHub checks pull requests that change the app again from 2026-12-18 (ADR-0027), once its billing hold is cleared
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

Verified on this computer on 2026-12-19: every task done and every exit criterion met. What remains is the release, and before it migration 0013 on Supabase, which needs the owner's yes.

## Phase 2 — Settle clashes

- [ ] The spec's own demo works with the real model: three onboarding SOPs, and day 1 against day 3 is caught and settled.
- [ ] The mediator's scores on the labelled set still meet the bar, run through the app's own code.
- [ ] With the AI switched off, everything from Phase 1 still works and says what was not checked.
- [ ] No test or code path lets the mediator change official text or answer for a person.
- [ ] An unresolved clash shows both versions to every reader.

Not started.

## Phase 3 — Agents join in

- [ ] Claude Code connects with a token, reads an SOP, drafts, submits, and answers when its person says so.
- [ ] One scenario run through the web and through the tools leaves the same events, apart from "via agent".
- [ ] A withdrawn token stops working on the next request.
- [ ] A decision is recorded on how the Claude app connects.
- [ ] Ben's assistant submits a change, and Ana's open Claude Code session tells her within seconds that it needs her answer.
- [ ] Someone with no assistant or page open gets an email about a change that needs them within 30 minutes.

Not started.

## Phase 4 — Owners and upkeep

- [ ] On a gated document nothing becomes official without the owner, proven across the web and the tools.
- [ ] Every override has a reason, and everyone involved can see it.
- [ ] Reopening a line shows its record before it accepts a reason.
- [ ] A section past its freshness window asks one person, and their answer is in the record.
- [ ] A draft on changed text cannot overwrite the newer version without saying so.

Not started.

## Phase 5 — Ready for a real team

- [ ] A full copy downloads, and restoring it into an empty database gives the same documents and record.
- [ ] The security review has no open serious finding.
- [ ] An organization runs the mediator on its own key, on a model that met the bar.
- [ ] A monthly cost cap pauses checks and says so.
- [ ] One team runs a real SOP for 30 days, and at least half its members open the decision record — at release

Started early: the team owner saves the team's own AI key on the Account page, brought forward on 2026-12-17. Nothing uses the key yet, and the rest of this phase is not started.
