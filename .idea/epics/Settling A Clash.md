---
title: Settling A Clash
created: 2026-12-15
updated: 2026-12-19
tags: [epic, clashes]
status: in-progress
theme: Catching Clashes
phase: 2
sources: [Relayed Negotiation, Clashes Stay Visible]
---

# Settling A Clash

## Outcome

The people on each side of a clash hear each other's reasons and settle on one version, or both versions stay visible and marked unresolved.

## Acceptance criteria

- [x] Each side is told what the other wrote and why, with three answers: keep mine, accept theirs, or propose something else — verified by found.test.ts (each side shown the other's words and reason; keep, accept and propose, each recorded as the person) and clash-check.e2e.ts, b02b47a and b147d35, 2026-12-19 (5 pts) ^tsk-8cc4bb
- [x] When every side is on the same text the clash is settled, and the settled text carries on through the round — verified by found.test.ts (settled once both sides name one version, and the change carries on through its round to become official) and clashes.test.ts, b02b47a, 2026-12-19 (5 pts) ^tsk-4a3ed5
- [x] A clash nobody settles shows both versions in the document, marked unresolved, and silence never settles it — verified by found-open.test.ts and found.test.ts (open until settled; silence never settles it) and clash-check.e2e.ts (both versions to a reader on neither side, the lines marked in place), b02b47a and b147d35, 2026-12-19 (3 pts) ^tsk-c70989
- [x] Where a change contradicts an official line, that line's last editor is asked too — verified by worker.test.ts (a clash with an official line asks its last editor) and found.test.ts (their answer opens a draft of their own, never a change to the line), 4f49039 and b02b47a, 2026-12-19 (3 pts) ^tsk-43a28f
- [x] If a document has no owner, its creator can break the tie with a reason that everyone sees — verified by found.test.ts (with no owner the creator breaks a tie, of either kind, only with a reason everyone sees; never while the team has an owner), b02b47a. The page offers it; no browser test plays a team without an owner, 2026-12-19 (2 pts) ^tsk-647ca1
- [x] Every message relayed and every reply is in the record — verified by found.test.ts, history.test.ts and line.test.ts (each relay and each reply one event, shown in History and in the line's record), b02b47a, 2026-12-19 (1 pt) ^tsk-c47cb4

## Approach

A clash is a small state machine over its sides' positions. The mediator's message is built around the person's own reason, quoted rather than paraphrased.

## Dependencies

- Blocked by: [[Clash Check On Submit]]

> [!warning] Risks
> - Three or more sides on one line: model a clash as a set of positions from the start, not a pair.

## Related

- Theme: [[Catching Clashes]]
- From: [[Relayed Negotiation]] · [[Clashes Stay Visible]]
- Comes first, without AI: same-step clashes in [[Document Activity Panel]], Phase 1 ([[ADR-0018 Activity Panel Approval Gate And Owner Edits]])
- Decisions: [[ADR-0032 Settling Clashes The Checker Finds]] · [[ADR-0031 How The Clash Checker Is Picked]]
- Phase: 2, in [[ROADMAP]]
