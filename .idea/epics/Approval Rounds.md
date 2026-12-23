---
title: Approval Rounds
created: 2026-12-15
updated: 2026-12-23
tags: [epic, agreeing]
status: done
theme: Agreeing On Changes
phase: 1
sources: [Batched Approval With Deadlines, Silence Counts As Yes, Majority Objection Sends It Back]
---

# Approval Rounds

## Outcome

Submitted changes go out together with a deadline, people agree or object, and the official text changes when the round closes, without anyone having to press a button.

## Acceptance criteria

- [x] Submissions are raised at the document's interval with a deadline; the defaults are daily and 48 hours and can be changed per document — verified by rounds.test.ts (out at once on a quiet document, later ones wait for the interval, 48 hours to answer, as ADR-0019 rule 1 reads it), server/rounds/rounds.test.ts (the owner sets both times per document) and approval.e2e.ts, 0916228 and 4920fca, 2026-12-17 (5 pts) ^tsk-27fc31
- [x] Everyone involved sees what is waiting for them and the deadline in their own time zone, with "no response counts as agreeing" — verified by time-zone.test.ts, time-zone.e2e.ts (Tokyo and Los Angeles, with and without scripts) and pending.test.ts, 81356d6, 2026-12-19 (3 pts) ^tsk-fe30ae
- [x] A person agrees, or objects with a reason, and can change the answer until the round closes — verified by server/rounds/rounds.test.ts (an objection needs a reason; an answer changes until it closes) and approval.e2e.ts, 0916228 and 4920fca, 2026-12-17 (3 pts) ^tsk-ce07df
- [x] At the deadline silence is recorded as "no response, counted as agreeing", and the change becomes official — verified by rounds.test.ts and server/rounds/rounds.test.ts (silence recorded at the deadline, the change official) and activity.e2e.ts, 0916228, 2026-12-17 (3 pts) ^tsk-7e49fd
- [x] More than half objecting sends the change back to its author; exactly half does not — verified by rounds.test.ts (exactly half agreed, more than half back), server/rounds/rounds.test.ts, pending.test.ts and approval.e2e.ts, 0916228 and 4920fca, 2026-12-17 (2 pts) ^tsk-d9fe79
- [x] Objections and their reasons show beside an approved change — verified by pending.test.ts (who objected and why, beside an agreed change) and activity.e2e.ts, 0916228 and 4920fca, 2026-12-17 (2 pts) ^tsk-a9f569
- [x] A round closes on time with nobody on the site, and closing it twice changes nothing, proven by a test with a controlled clock — verified by server/rounds/rounds.test.ts (the scheduled tick on a controlled clock closes it at 48 hours; closing again, and five closers at once, change nothing), functions.test.ts and jobs.test.ts, 0916228, 2026-12-17 (5 pts) ^tsk-8f9b55
- [x] The team owner switches the approval gate on for a department or for the whole team's open documents; it is off by default, off means a submitted change is official at once, a document in several departments is gated if any of them is, and each switch is recorded — verified by server/rounds/rounds.test.ts (off by default; gated if any of its departments is), pending.test.ts (the owner only, each switch recorded) and approval.e2e.ts, 0916228 and 4920fca, 2026-12-17 (3 pts) ^tsk-cb387d
- [x] A change revised after people answered asks them again, and the reason given for the revision shows with it — verified by server/rounds/rounds.test.ts (everyone asked again, the reason kept), pending.test.ts and approval.e2e.ts, 0916228 and 4920fca, 2026-12-17 (2 pts) ^tsk-870788
- [x] A change whose author leaves the team, removed by the team owner or by deleting their account, goes back to them at once and never becomes official; nobody is asked about it any more, and History says why — verified by server/rounds/rounds.test.ts (both of a removed author's changes back at once with why, kept for them, an answer refused, never official; a removal and a round closing at once settle it once; one missed goes back at its deadline), accounts/delete.test.ts (sent back and let go with a deleted account; a removed person's kept until their account goes), clashes.test.ts (the clash gone with it) and history.test.ts ("Its author left the team."), 9d0e6d9, 2026-12-18 (2 pts) ^tsk-2dab7d
- [x] How changes go out is changed in a sheet over the page, the one form sheet the app shares, which closes once saved — verified by approval.e2e.ts (the settings opened in a sheet, saved, and the sheet closed) and clash-demo.e2e.ts (the same sheet used to send changes at once), 6122d83, 2026-12-23 (1 pt) ^tsk-96410f

## Approach

Rounds apply only where the team owner has switched the gate on ([[ADR-0018 Activity Panel Approval Gate And Owner Edits]]); everywhere else a change is official at once, as before. The rules are pure functions over a clock, the involved people and their answers, tested apart from the database. A scheduled job closes rounds; opening a document closes any that are due. See [[ADR-0006 Rules The Spec Leaves Open]], [[ADR-0007 Deadlines Close On Schedule And On Read]] and, for when a change goes out and what becomes official, [[ADR-0019 How Rounds Go Out And Close]]. A change whose author leaves the team goes back to them: [[ADR-0026 A Waiting Change Goes Back When Its Author Leaves]]. A reader's time zone comes from their own browser: [[ADR-0030 The Reader's Time Zone Comes From Their Browser]].

## Dependencies

- Blocked by: [[SOP Editor With Drafts]]

> [!warning] Risks
> - Two closers running at once: closing takes a row lock and checks the status again.

## Related

- Theme: [[Agreeing On Changes]]
- From: [[Batched Approval With Deadlines]] · [[Silence Counts As Yes]] · [[Majority Objection Sends It Back]]
- Shown in: [[Document Activity Panel]] (Pending and Conflicts)
- Phase: 1, in [[ROADMAP]]
