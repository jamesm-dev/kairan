---
title: Reopening Approved Lines
created: 2026-12-15
updated: 2026-12-20
tags: [epic, agreeing]
status: done
theme: Agreeing On Changes
phase: 4
sources: [Reopen With A Reason]
---

# Reopening Approved Lines

## Outcome

Anyone who can edit can ask to change an approved line, after seeing why it says what it says.

## Acceptance criteria

- [x] Asking to reopen a line shows its decision record first, then asks for a reason — verified by reopen.test.ts (refused without the newest record entry the person was shown, or with no reason), reopen.e2e.ts (from "Why?" to Reopen: the record first, then words and a reason) and owners-demo.e2e.ts (Fay reads why a December line says that, then asks), 0e6282b and 770b03c, 2026-12-20 (3 pts) ^tsk-4a0f7a
- [x] The request goes through a round like any change, linked to the decision it reopens — verified by reopen.test.ts (into a round where the document asks for agreement, pointing at the line's own entry), upkeep-record.test.ts (History and the line record name the entry it questions) and owners-demo.e2e.ts (the record shows her ask), 0e6282b, a887a9b, 65792c3 and 770b03c, 2026-12-20 (2 pts) ^tsk-95fd4c
- [x] Agents can do the same through `request_reopen`, which returns the record before accepting a reason — verified by tools.test.ts (`request_reopen` returns the record first, then asks with the same entries as the page, marked as an assistant's; who may reopen is who may edit) and evidence.test.ts (a reopen reason is not the person's evidence), 27c354c, 2026-12-20 (2 pts) ^tsk-ea9e44

## Approach

A reopen is a submission that points at the event it questions.

## Dependencies

- Blocked by: [[Decision Record Beside The Document]]
- Blocked by: [[Kairan Tools For Agents]]

> [!warning] Risks
> - Repeated reopening of one line: the request shows how often it has been reopened.

## Related

- Theme: [[Agreeing On Changes]]
- From: [[Reopen With A Reason]]
- Decisions: [[ADR-0038 Reopening Freshness And Draft Warnings]] · [[ADR-0037 Document Owners Sign-Off And Overrides]]
- Phase: 4, in [[ROADMAP]]
