---
title: Safe To Rely On
created: 2026-12-15
updated: 2026-12-20
tags: [epic, knowing-why]
status: planned
theme: Knowing Why
phase: 5
sources: [Append-Only Event Log, Accounts And Invite Links]
---

# Safe To Rely On

## Outcome

A team outside the project can trust Kairan with a real document for a month.

## Acceptance criteria

- [ ] An Admin downloads a full copy of the organization's documents and record, and a restore from it is tested (5 pts) ^tsk-0ccc77
- [ ] A creator can reset a member's access with a one-time link, since no email is sent in v1 (2 pts) ^tsk-b58243
- [ ] A privacy page says what is sent to the AI, what is stored, and what an erasure request does (2 pts) ^tsk-aa9a8b
- [ ] A security review of sign-in, invites, tokens and access has no open serious finding (3 pts) ^tsk-78c2c6
- [ ] The main screens pass automated accessibility checks and a keyboard walk-through (2 pts) ^tsk-8a16ae
- [ ] Costs are visible: checks run, tokens used and the estimate for the month, with a cap that pauses checks visibly (3 pts) ^tsk-1e2a52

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
- Decisions: [[ADR-0039 A Full Copy Of A Team And Its Restore]] · [[ADR-0040 Check Costs The Monthly Cap And The Team Key]] · [[ADR-0041 Access Reset Links]]
- Phase: 5, in [[ROADMAP]]
