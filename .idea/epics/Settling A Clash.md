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

- [ ] Each side is told what the other wrote and why, with three answers: keep mine, accept theirs, or propose something else (5 pts) ^tsk-8cc4bb
- [ ] When every side is on the same text the clash is settled, and the settled text carries on through the round (5 pts) ^tsk-4a3ed5
- [ ] A clash nobody settles shows both versions in the document, marked unresolved, and silence never settles it (3 pts) ^tsk-c70989
- [ ] Where a change contradicts an official line, that line's last editor is asked too (3 pts) ^tsk-43a28f
- [ ] If a document has no owner, its creator can break the tie with a reason that everyone sees (2 pts) ^tsk-647ca1
- [ ] Every message relayed and every reply is in the record (1 pt) ^tsk-c47cb4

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
