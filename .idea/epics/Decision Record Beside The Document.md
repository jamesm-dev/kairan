---
title: Decision Record Beside The Document
created: 2026-12-15
updated: 2026-12-23
tags: [epic, knowing-why]
status: done
theme: Knowing Why
phase: 1
sources: [Append-Only Event Log, Per-Line Decision Record]
---

# Decision Record Beside The Document

## Outcome

Selecting any line shows who wrote it, who agreed, objected or did not reply, and why it says what it says.

## Acceptance criteria

- [x] Every action in Phase 1 writes one event holding who, when, where, before, after, the reason, and whether it came through an agent — verified by access/actions.test.ts (each action's entries: actor's label, the time passed in, team, step, reason, before and after, not through an agent) and db/events.test.ts (every kind of action across a team), 03632db, 2026-12-19 (3 pts) ^tsk-f9ce98
- [x] Selecting a line shows its history in plain sentences, oldest first, including silent answers — verified by line.test.ts (every kind of entry, silent answers, names, paging), render.test.ts and line-record.e2e.ts (tap, keyboard, without scripts, nothing sideways), 03632db, 2026-12-19 (5 pts) ^tsk-b808fa
- [x] The official document always matches what replaying its events produces, proven by a test on random sequences — verified by replay.test.ts (100 seeded sequences of real actions; the replay equals the official document after each), 03632db, 2026-12-19 (3 pts) ^tsk-5fc7f7
- [x] Each entry names people through a label that can later be replaced without touching the entry — verified by db/events.test.ts (labels only, no email in any entry; History changes after a removal or a deletion while the entries stay byte-identical), 03632db, 2026-12-19 (2 pts) ^tsk-806386
- [x] "Why?" opens the record beside the text from md up, as wide as the activity panel and widened with it, and as a sheet from the bottom on a phone; the keyboard lands in it, and Close and Escape go back to the line — verified by line-record.e2e.ts (beside the text from md up and a sheet from the bottom on a phone; the keyboard in it, Escape and Close back to the line; 352 pixels like the docked panel, and its edge widening both to half, from the keyboard and the pointer), 6122d83, 2026-12-23 (2 pts) ^tsk-7082bb

## Approach

Events and current state are written in one transaction. The record is a reading of the log, never a second store. See [[ADR-0005 One Event Log With Current-State Tables]]. An entry that adds or moves a step says where it goes, so the record replays to the official document: [[ADR-0028 The Record Says Where Each Step Goes]].

## Dependencies

- Blocked by: [[Walking Skeleton]]

> [!warning] Risks
> - An action that forgets its event: the only write path to the state tables takes the event as an argument.

## Related

- Theme: [[Knowing Why]]
- From: [[Append-Only Event Log]] · [[Per-Line Decision Record]]
- Beside it: [[Document Activity Panel]] shows the whole document's history; this shows one line's
- Phase: 1, in [[ROADMAP]]
