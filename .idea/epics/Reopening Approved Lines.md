---
title: Reopening Approved Lines
created: 2026-12-15
updated: 2026-12-19
tags: [epic, agreeing]
status: planned
theme: Agreeing On Changes
phase: 4
sources: [Reopen With A Reason]
---

# Reopening Approved Lines

## Outcome

Anyone who can edit can ask to change an approved line, after seeing why it says what it says.

## Acceptance criteria

- [ ] Asking to reopen a line shows its decision record first, then asks for a reason (3 pts) ^tsk-4a0f7a
- [ ] The request goes through a round like any change, linked to the decision it reopens (2 pts) ^tsk-95fd4c
- [ ] Agents can do the same through `request_reopen`, which returns the record before accepting a reason (2 pts) ^tsk-ea9e44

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
