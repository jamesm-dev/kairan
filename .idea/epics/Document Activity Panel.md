---
title: Document Activity Panel
created: 2026-12-16
updated: 2026-12-23
tags: [epic, agreeing]
status: done
theme: Agreeing On Changes
phase: 1
sources: [Activity Panel Beside The Document]
---

# Document Activity Panel

## Outcome

Beside every document a panel shows what is waiting, what clashes and what changed, each change as old lines against new with the changed words marked, and the team owner can fix the text in place without anyone's waiting change being lost.

## Acceptance criteria

- [x] One comparison of two versions of a step, shared by Pending, Conflicts and History: old lines red, new lines green, the changed words highlighted inside them, capped for very long steps, proven by unit tests on Markdown steps — verified by diff.test.ts (lists, headings and tables compared line by line, then word by word; one size limit per page) and activity.e2e.ts (the marked words), 5cfe6d9 and 2a61803, 2026-12-17 (3 pts) ^tsk-02d8c1
- [x] A panel on the right of a document's page with Pending, Conflicts and History in that order; it folds away and stays folded in that browser; on a phone it opens as a sheet; nothing overflows the page — verified by activity.e2e.ts (the order, folding remembered, a sheet on a phone, nothing overflowing), 81356d6, 2026-12-19 (3 pts) ^tsk-28dc9b
- [x] History lists every change to the document, newest first, with who (by label), when, the reason and the comparison, including changes made before the panel existed; a long history loads in pages — verified by history.test.ts (newest first with who, when, the reason and the comparison; entries from before the panel; pages) and activity.e2e.ts, 5cfe6d9 and 2a61803, 2026-12-17 (3 pts) ^tsk-ba34f3
- [x] Pending lists each waiting change with its author, reason, deadline in the reader's time zone, the answers so far and the comparison; a revised change shows the reason for the revision — verified by pending.test.ts and time-zone.e2e.ts, 81356d6, 2026-12-19 (3 pts) ^tsk-463f8b
- [x] Conflicts lists same-step clashes, two waiting changes to the same step, and each author keeps theirs, accepts the other's or writes a combined version; every answer is in the record; no AI is called — verified by clashes.test.ts (every version shown to every reader; keep, accept, combine, and the owner settles, each in the record; silence never settles) and conflicts.e2e.ts, 03e9797, 1ba99a4 and 0e218e1, 2026-12-17 (5 pts) ^tsk-496b7b
- [x] The team owner turns a document to editing in place with an Edit control; saving makes it official at once, with no round, recorded with their label, the time, each step changed and an optional reason, "Edited directly by the owner" when empty — verified by owner.test.ts (official at once, with the owner's label, the time, each step and the reason or its default) and owner-edit.e2e.ts, 90ab7bb, 2026-12-17 (5 pts) ^tsk-a65361
- [x] Waiting changes to a step the owner changed stay exactly as they were, marked "changed by the owner since" in Pending, and are never applied over the newer text: when their round closes they go back to their author — verified by server/rounds/rounds.test.ts (waiting changes untouched, sent back when their round closes), pending.test.ts (marked changed by the owner since) and approval.e2e.ts, 90ab7bb, 0916228 and 4920fca, 2026-12-17 (2 pts) ^tsk-f9c04f
- [x] Only people who can read a document see its panel, History included; Pending and Conflicts never show a private draft; owner edits and switching a gate are refused to everyone but the owner of the document's own team, another team's owner included; proven route by route — verified by gate-route.e2e.ts, routes.test.ts, owner.test.ts, pending.test.ts, approval.e2e.ts and owner-edit.e2e.ts, 81356d6, 2026-12-19 (2 pts) ^tsk-707a42
- [x] On a wide screen the panel's edge is dragged to widen it, from its usual width to half the page beside the sidebar, and the width is kept in that browser; while it is folded away, a round button at the bottom right brings it back; the same three lists also open as a page of their own, for the same people — verified by activity.e2e.ts (dragged to half the page and kept, the round button, the page of its own), activity.test.ts and access.e2e.ts, c746374 and 6cfa8cb, 2026-12-17 (2 pts) ^tsk-5e9d17
- [x] While editing in place the team owner changes the title as well, saved with the text and shown old against new in History; a title another document has or had is refused in plain words; a pencil beside the title opens editing — verified by owner.test.ts (the title saved with the text, in History; taken and once-used titles refused in plain words) and owner-edit.e2e.ts (the pencil), 0adee73 and 1cf7513, 2026-12-17 (2 pts) ^tsk-7b20d9
- [x] A demo document of at least 15 steps carries five members' changes: some official, some waiting, one same-step clash and one owner edit, in the local data and the tests — verified by history.test.ts (five members' changes on a 15-step document, one owner edit), demo.test.ts (four waiting, one clash), approval.e2e.ts, conflicts.e2e.ts and activity.e2e.ts, 5cfe6d9, 4920fca and 03e9797, 2026-12-17 (2 pts) ^tsk-d695cf
- [x] The panel is an overview: Pending, Conflicts and the latest three changes, each with who, when and the reason; every change, old against new and in pages, is on the activity page one link away, per [[ADR-0047 Activity Panel Is An Overview]] — verified by activity.e2e.ts (Pending, Conflicts and the three latest changes in the panel, each with who and when, then every change old against new on the activity page through See all activity), owner-edit.e2e.ts (the reason on a panel line) and agent-tools.e2e.ts (a change read in full on the activity page), and history.test.ts (older changes a page at a time), 6122d83, 2026-12-23 (3 pts) ^tsk-889f29

## Approach

The panel reads; it never becomes a second store. History is a reading of the event log, whose entries already keep each step's text before and after ([[ADR-0005 One Event Log With Current-State Tables]]). Pending and Conflicts read the waiting changes of [[Approval Rounds]]. The comparison is one pure function, line by line and then word by word inside changed lines, used by all three sections and tested apart from the page; the server caps its size, and the page shows its pieces as plain text with classes, never as HTML. Owner edits go through `record()` like every change, with a type of their own, and skip the round only. Decided in [[ADR-0018 Activity Panel Approval Gate And Owner Edits]].

Order of work: the comparison, the panel and History first (they need nothing new), then owner edits, then Pending and Conflicts once Approval Rounds has waiting changes.

## Dependencies

- Blocked by: [[SOP Editor With Drafts]] (submitted changes); Pending, Conflicts and the "changed by the owner since" mark also by [[Approval Rounds]]
- Related: [[Decision Record Beside The Document]] shows one line's history when it is selected; this panel shows the whole document's

> [!warning] Risks
> - A word comparison on a very long step is slow or unreadable. Early sign: a step over a few thousand characters in a trial team's documents.
> - Owner edits used so often that rounds stop meaning anything. Early sign: more owner edits than submissions on a gated document.
> - The panel crowds the document on a phone. Early sign: the reading width drops below the budget in SPECS.

## Related

- Theme: [[Agreeing On Changes]]
- From: [[Activity Panel Beside The Document]]
- Decision: [[ADR-0018 Activity Panel Approval Gate And Owner Edits]] · [[ADR-0019 How Rounds Go Out And Close]] · [[ADR-0020 Settling Same-Step Clashes]] · [[ADR-0030 The Reader's Time Zone Comes From Their Browser]]
- Later, with the mediator: [[Settling A Clash]] · [[Wording And Combined Versions]]
- Phase: 1, in [[ROADMAP]]
