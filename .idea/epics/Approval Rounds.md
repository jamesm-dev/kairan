---
title: Approval Rounds
created: 2026-12-15
updated: 2026-12-16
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
- [ ] The team owner switches the approval gate on for a department or for the whole team's open documents; it is off by default, off means a submitted change is official at once, a document in several departments is gated if any of them is, and each switch is recorded (3 pts) ^tsk-cb387d
- [ ] A change revised after people answered asks them again, and the reason given for the revision shows with it (2 pts) ^tsk-870788

## Approach

Rounds apply only where the team owner has switched the gate on ([[ADR-0018 Activity Panel Approval Gate And Owner Edits]]); everywhere else a change is official at once, as before. The rules are pure functions over a clock, the involved people and their answers, tested apart from the database. A scheduled job closes rounds; opening a document closes any that are due. See [[ADR-0006 Rules The Spec Leaves Open]], [[ADR-0007 Deadlines Close On Schedule And On Read]] and, for when a change goes out and what becomes official, [[ADR-0019 How Rounds Go Out And Close]].

## Dependencies

- Blocked by: [[SOP Editor With Drafts]]

> [!warning] Risks
> - Two closers running at once: closing takes a row lock and checks the status again.

## Related

- Theme: [[Agreeing On Changes]]
- From: [[Batched Approval With Deadlines]] · [[Silence Counts As Yes]] · [[Majority Objection Sends It Back]]
- Shown in: [[Document Activity Panel]] (Pending and Conflicts)
- Phase: 1, in [[ROADMAP]]
