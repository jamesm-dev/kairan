---
title: Safe To Rely On
created: 2026-12-15
updated: 2026-12-24
tags: [epic, knowing-why]
status: in-progress
theme: Knowing Why
phase: 5
sources: [Append-Only Event Log, Accounts And Invite Links]
---

# Safe To Rely On

## Outcome

A team outside the project can trust Kairan with a real document for a month.

## Acceptance criteria

- [x] An Admin downloads a full copy of the organization's documents and record, and a restore from it is tested — verified by backup.test.ts (only the team owner, with their password, gets a signed zip holding exactly the team's rows and no secret; a restore puts every row back and the pages read the same; it refuses an edited file, another migration, another team's rows and a database that already holds the team), columns.test.ts (every column is copied or left out on purpose), backup.e2e.ts and phase5-demo.e2e.ts, ac82722, 56f2408 and 62d3d42, 2026-12-20 (5 pts) ^tsk-0ccc77
- [x] A creator can reset a member's access with a one-time link, since no email is sent in v1 — verified by reset.test.ts (only the team owner makes one, never for themselves in any letter case; 32 random bytes kept as SHA-256 only, 24 hours, one use even when two arrive at once, withdrawn by a new link, by leaving or by removal; using it sets a password, ends sessions and replaces the recovery codes), empty-password.test.ts (an account with no password is refused outright), backup.test.ts (the restore command's link for the team owner), reset.e2e.ts and phase5-demo.e2e.ts, 62d3d42 and 76fed29, 2026-12-20 (2 pts) ^tsk-b58243
- [x] A privacy page says what is sent to the AI, what is stored, and what an erasure request does — verified by privacy.test.ts (it names the one AI company the app calls, lists exactly the cookies the code sets, and sends no script), team-key-claim.test.ts (what it says about a team's own key stays true while no model is offered) and privacy.e2e.ts (there signed out, linked from sign-in and the Account page), 4364679 and 5c83fe9, 2026-12-20 (2 pts) ^tsk-aa9a8b
- [x] A security review of sign-in, invites, tokens and access has no open serious finding — verified by [[ADR-0042 The Phase 5 Security Review]] (the whole app audited at 711e2bc in three parts; the one serious finding, Claude answers that were never counted, and every moderate one fixed), worker.cost.test.ts and claude.test.ts (every call counted whatever its answer, a timeout at the most it could cost), audit-accounts.test.ts and forms.test.ts (no session or password change survives a reset made meanwhile; keys and open links withdrawn), limit.test.ts (heavy downloads limited before anything is read), backup.test.ts and backup.e2e.ts (copies throttled), 7402ba2, cda4fed and 443ae7d, 2026-12-20; reviewed again before release in [[ADR-0049 The Pre-Release Security Review]] (the whole app read at 3fe5fe0 in four parts, no serious finding, the moderate and low ones fixed) by sign-in/security-review.test.ts, reset.test.ts, access-requests.test.ts, worker.cost.test.ts, openai.test.ts, app-role.test.ts (the app's own role cannot change or remove an entry, nor alter a table or trigger), email-verified-migration.test.ts, sign-in-providers.e2e.ts and agent-tokens.e2e.ts, 98493df, 2026-12-24 (3 pts) ^tsk-78c2c6
- [x] The main screens pass automated accessibility checks and a keyboard walk-through — verified by a11y.e2e.ts (axe finds no serious or critical problem on the main screens, signed out and signed in, and the keyboard alone goes from sign-in to another member agreeing), c85039f, 2026-12-20 (2 pts) ^tsk-8a16ae
- [x] Costs are visible: checks run, tokens used and the estimate for the month, with a cap that pauses checks visibly — verified by costs.test.ts (this month and last by payer and model; the team cap and Kairan's ceilings hold checks, passed by at most one batch; failed and lost calls counted; held teams cannot starve the others), prices.test.ts, costs.e2e.ts (a low limit holds the check and says so, raising it lets it run; only the team owner sees Costs), demo.test.ts and phase5-demo.e2e.ts, 6a52a63, 76fed29 and d3bb3de, 2026-12-20 (3 pts) ^tsk-1e2a52

## Approach

The free database plan has no automatic backups, so the download is the backup until the plan changes.

## Dependencies

- Blocked by: [[Clash Check On Submit]]
- Blocked by: [[Gated Documents And Overrides]]

> [!warning] Risks
> - The free database pauses after a week without use: the trial team is told, and the first upgrade is the database plan.

## Related

- Theme: [[Knowing Why]]
- From: [[Append-Only Event Log]] · [[Accounts And Invite Links]]
- Decisions: [[ADR-0039 A Full Copy Of A Team And Its Restore]] · [[ADR-0040 Check Costs The Monthly Cap And The Team Key]] · [[ADR-0041 Access Reset Links]] · [[ADR-0042 The Phase 5 Security Review]] · [[ADR-0049 The Pre-Release Security Review]] · [[ADR-0050 The App Runs As A Role That Owns Nothing]]
- Phase: 5, in [[ROADMAP]]
