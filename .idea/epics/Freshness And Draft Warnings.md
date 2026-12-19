---
title: Freshness And Draft Warnings
created: 2026-12-15
updated: 2026-12-19
tags: [epic, upkeep]
status: planned
theme: Staying Current
phase: 4
sources: [Freshness Checks, Draft Collision Warnings]
---

# Freshness And Draft Warnings

## Outcome

Old sections get confirmed or updated, and long-running drafts find out early that the ground moved.

## Acceptance criteria

- [ ] A section not reviewed in 90 days asks its last editor, or the owner, to confirm or update it; the window can be changed per document (3 pts) ^tsk-82cbe9
- [ ] A confirmation is recorded and resets the clock, from the web or through `confirm_section` (2 pts) ^tsk-b935cd
- [ ] Someone with a draft on a section is warned when a change to it is submitted or becomes official, without the draft being read (3 pts) ^tsk-d7eb30
- [ ] A draft based on old text shows what changed since, and cannot silently undo it (3 pts) ^tsk-cac64d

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
