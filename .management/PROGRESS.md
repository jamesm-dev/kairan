---
title: PROGRESS
created: 2026-12-15
updated: 2026-12-15
tags: [progress, management]
status: active
---

# PROGRESS

**Phase 0 - Walking skeleton:** 7/11 tasks, 4 of 9 exit criteria met
**Readiness:** 4 of 7 gates met. Open: Exit criteria, Tasks, Deploy path

The dashboard is put off until Phase 1, which gives the app its own controls to build it from.

| Phase | Goal | Tasks | Status |
|---|---|---|---|
| 0 | Walking skeleton | 7/11 | in-progress |
| 1 | Agree on one SOP | 0/23 | planned |
| 2 | Settle clashes | 0/16 | planned |
| 3 | Agents join in | 0/10 | planned |
| 4 | Owners and upkeep | 0/11 | planned |
| 5 | Ready for a real team | 0/10 | planned |

## Deployment readiness — Phase 0

- [ ] **Exit criteria** — 4 of 9 met, 3 at release, 2 open: the checks on GitHub, and the model scores
- [ ] **Tasks** — 4 tasks wait for the owner
- [x] **Tests** — 94 unit and 12 browser tests passed on 2026-12-15; both epics have linked runs
- [x] **Checks** — lint, types and build pass on this computer, 2026-12-15
- [x] **Pull requests** — none; there is no repository on GitHub yet
- [x] **Risks** — no critical item, 2 warnings
- [ ] **Deploy path** — never deployed

## Phase 0 — Walking skeleton

- [x] One command in `app/` starts the app with no outside service, and a page shows an SOP read from the database. — 2026-12-15, `pnpm dev` in a fresh clone and document.e2e.ts
- [ ] Lint, typecheck, unit tests, a browser test and the build pass locally and in CI.
- [x] A fresh copy goes from clone to running in under 15 minutes by following the README. — 2026-12-15, 28 s with an empty package store; not yet tried by another person
- [x] The events table refuses edits and deletes, proven by a test. — 2026-12-15, db.test.ts
- [ ] An ADR records the mediator model and its scores against the quality bar, or what changes because none met it.
- [x] The performance budget that can be measured locally is recorded in SPECS. — 2026-12-15, `pnpm perf`
- [ ] It is deployed and reachable — at release
- [ ] The scheduled function is seen to run by itself on the live site — at release
- [ ] The performance budget is measured on the live site from a phone — at release

What remains: the model scores, the first run of the checks on GitHub, and the release.

## Phase 1 — Agree on one SOP

- [ ] A browser test plays three people from sign-up to an official SOP, with one agreeing, one objecting and one silent.
- [ ] A round closes at its deadline with nobody on the site, proven with a controlled clock.
- [ ] No person can read another's draft or a document they were not added to, proven across every route.
- [ ] Selecting a line shows its author, answers, silent answers and reason.
- [ ] The performance budget still holds with 100 steps, 20 members and 5,000 events.

Not started.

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

Not started.
