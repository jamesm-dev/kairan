---
title: Freshness And Draft Warnings
created: 2026-12-15
updated: 2026-12-20
tags: [epic, upkeep]
status: done
theme: Staying Current
phase: 4
sources: [Freshness Checks, Draft Collision Warnings]
---

# Freshness And Draft Warnings

## Outcome

Old sections get confirmed or updated, and long-running drafts find out early that the ground moved.

## Acceptance criteria

- [x] A section not reviewed in 90 days asks its last editor, or the owner, to confirm or update it; the window can be changed per document — verified by freshness/index.test.ts (one person per lapsed section in a run, the last editor first; the window set per document by the right people only), freshness.e2e.ts (the window saved; the asked person confirms without script), upkeep.test.ts (the ask waits until the section is reviewed) and owners-demo.e2e.ts, 9dc6aaf, a887a9b and 770b03c, 2026-12-20 (3 pts) ^tsk-82cbe9
- [x] A confirmation is recorded and resets the clock, from the web or through `confirm_section` — verified by freshness/index.test.ts (a confirmation, or an official change to the section, closes the ask and resets the clock), freshness.e2e.ts, upkeep-record.test.ts (confirmations on the line record), tools.test.ts (`confirm_section` with the person's words) and owners-demo.e2e.ts (its record says so), 9dc6aaf, 27c354c and 770b03c, 2026-12-20 (2 pts) ^tsk-b935cd
- [x] Someone with a draft on a section is warned when a change to it is submitted or becomes official, without the draft being read — verified by upkeep.test.ts (the author of a draft is warned when a change to one of its steps is sent in, revised or made official, from the steps kept when it was saved, never its words; never the person who made the change) and since.test.ts, a887a9b and 2633fbb, 2026-12-20 (3 pts) ^tsk-d7eb30
- [x] A draft based on old text shows what changed since, and cannot silently undo it — verified by since.test.ts (what became official since: who, when, why, the old words and the new; the draft put on the new version keeps newer words in every step it did not change, and a page older than the saved draft is refused) and draft-since.e2e.ts (with and without script), 2633fbb, 2026-12-20 (3 pts) ^tsk-cac64d

## Approach

Both run from the scheduled job that closes rounds. Neither uses the AI.

## Dependencies

- Blocked by: [[Approval Rounds]]
- Blocked by: [[Kairan Tools For Agents]]

> [!warning] Risks
> - Ninety days is hard to see in a trial: the window is a setting, so a test document can use one day.

## Related

- Theme: [[Staying Current]]
- From: [[Freshness Checks]] · [[Draft Collision Warnings]]
- Decisions: [[ADR-0038 Reopening Freshness And Draft Warnings]]
- Phase: 4, in [[ROADMAP]]
