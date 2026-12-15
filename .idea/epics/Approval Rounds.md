---
title: Approval Rounds
created: 2026-12-15
updated: 2026-12-15
tags: [epic, agreeing]
status: planned
theme: Agreeing On Changes
phase: 1
sources: [Batched Approval With Deadlines, Silence Counts As Yes, Majority Objection Sends It Back]
---

# Approval Rounds

## Outcome

Submitted changes go out together with a deadline, people agree or object, and the official text changes when the round closes, without anyone having to press a button.

## Acceptance criteria

- [ ] Submissions are raised at the document's interval with a deadline; the defaults are daily and 48 hours and can be changed per document (5 pts) ^tsk-27fc31
- [ ] Everyone involved sees what is waiting for them and the deadline in their own time zone, with "no response counts as agreeing" (3 pts) ^tsk-fe30ae
- [ ] A person agrees, or objects with a reason, and can change the answer until the round closes (3 pts) ^tsk-ce07df
- [ ] At the deadline silence is recorded as "no response, counted as agreeing", and the change becomes official (3 pts) ^tsk-7e49fd
- [ ] More than half objecting sends the change back to its author; exactly half does not (2 pts) ^tsk-d9fe79
- [ ] Objections and their reasons show beside an approved change (2 pts) ^tsk-a9f569
- [ ] A round closes on time with nobody on the site, and closing it twice changes nothing, proven by a test with a controlled clock (5 pts) ^tsk-8f9b55

## Approach

The rules are pure functions over a clock, the involved people and their answers, tested apart from the database. A scheduled job closes rounds; opening a document closes any that are due. See [[ADR-0006 Rules The Spec Leaves Open]] and [[ADR-0007 Deadlines Close On Schedule And On Read]].

## Dependencies

- Blocked by: [[SOP Editor With Drafts]]

> [!warning] Risks
> - Two closers running at once: closing takes a row lock and checks the status again.

## Related

- Theme: [[Agreeing On Changes]]
- From: [[Batched Approval With Deadlines]] · [[Silence Counts As Yes]] · [[Majority Objection Sends It Back]]
- Phase: 1, in [[ROADMAP]]
