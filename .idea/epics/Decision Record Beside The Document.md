---
title: Decision Record Beside The Document
created: 2026-12-15
updated: 2026-12-16
tags: [epic, knowing-why]
status: planned
theme: Knowing Why
phase: 1
sources: [Append-Only Event Log, Per-Line Decision Record]
---

# Decision Record Beside The Document

## Outcome

Selecting any line shows who wrote it, who agreed, objected or did not reply, and why it says what it says.

## Acceptance criteria

- [ ] Every action in Phase 1 writes one event holding who, when, where, before, after, the reason, and whether it came through an agent (3 pts) ^tsk-f9ce98
- [ ] Selecting a line shows its history in plain sentences, oldest first, including silent answers (5 pts) ^tsk-b808fa
- [ ] The official document always matches what replaying its events produces, proven by a test on random sequences (3 pts) ^tsk-5fc7f7
- [ ] Each entry names people through a label that can later be replaced without touching the entry (2 pts) ^tsk-806386

## Approach

Events and current state are written in one transaction. The record is a reading of the log, never a second store. See [[ADR-0005 One Event Log With Current-State Tables]].

## Dependencies

- Blocked by: [[Walking Skeleton]]

> [!warning] Risks
> - An action that forgets its event: the only write path to the state tables takes the event as an argument.

## Related

- Theme: [[Knowing Why]]
- From: [[Append-Only Event Log]] · [[Per-Line Decision Record]]
- Beside it: [[Document Activity Panel]] shows the whole document's history; this shows one line's
- Phase: 1, in [[ROADMAP]]
