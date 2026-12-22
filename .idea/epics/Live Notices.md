---
title: Live Notices
created: 2026-12-17
updated: 2026-12-23
tags: [epic, access]
status: in-progress
theme: People And Agents
phase: 3
sources: [Live Notices Through Agents]
---

# Live Notices

## Outcome

Within two seconds of anything on a document that involves other team members, Kairan signals each of them on a channel only they can join, and their list of notices, on their Dashboard and through their assistant, says what happened.

## Acceptance criteria

- [ ] A one-day spike settles how a person's private live channel is secured without Supabase's own sign-in: a pass Kairan signs, with the narrowest key Supabase allows, opens only that person's channel and no table, a signal arrives within 2 seconds, and the result (the key, its empty entry in `.env.example`, the one address added to the page's security policy) is written into ADR-0024 (3 pts) ^tsk-b9f038
- [x] Every event other people can see on a document makes a notice for everyone who can see that document at that moment, except whoever caused it; notices that need someone are marked so (a round asking them, a clash with their change, an objection to or return of their change). Proven for each kind of event, and nobody without access is told — verified by flows.test.ts (who is told, through the real services, for each kind; nobody without access), notices.test.ts and write.test.ts, baa9e8a, 2026-12-19 (5 pts) ^tsk-c0dd7b
- [x] Notices are written by `record()` in the same transaction as their event, in a new table in the `kairan` schema, by a migration; read markers and "emailed" marks are bookkeeping written outside `record()`, as sessions and drafts are — verified by write.test.ts (notices written by record(), in the same transaction) and db.test.ts (the tables and migration 0015), baa9e8a, 2026-12-19 (2 pts) ^tsk-5a77bb
- [x] `get_updates` returns a person's notices since a marker, each with who, what, why and any deadline, only about documents they can still see, and moves the marker; the Dashboard reads the same list — verified by read.test.ts and updates.test.ts (since a marker, only documents still seen, the marker moved; the Dashboard reads the same list), b25a9c3, 44be698, a391c07 and 24eb413, 2026-12-19 (3 pts) ^tsk-4d2a02
- [x] The Dashboard shows a person's notices, from the same list as `get_updates`, so only about documents they can still see (a test shows someone who lost access sees nothing about that document). First comes what needs them (a round asking them, a clash with their change, an objection to or the return of their change), each with its deadline. Then come updates on documents they work on (created, drafted, changed, were asked about or own), newest first, unread marked. Opening one marks it read, for that person alone and only on their own notices; updates on other documents they can see are one tap away, and the list updates while the page is open — verified by read.test.ts (what needs the person first, then updates newest first; someone who lost access sees nothing) and live-notices.e2e.ts (Ana's open Dashboard shows Ben's change within 2 seconds; a notice opened reads as read), b25a9c3, 2026-12-19 (3 pts) ^tsk-5a4017
- [x] Once the transaction commits, a signal carrying no document text reaches the person's private channel within 2 seconds; another person's pass cannot join it; a lost signal loses nothing, because the list catches up from the marker — verified by signals.test.ts (a signal only after the outermost commit, never on a rollback, with no document text) and live-notices.e2e.ts on this computer; supabase.test.ts and pass.test.ts (one private topic per person, another's pass refused) for the published half, which the spike TSK-B9F038 still has to prove on Supabase, baa9e8a, b25a9c3 and 50d28b8, 2026-12-19 (5 pts) ^tsk-b3dbc5
- [x] An open Kairan page shows a new notice without reloading, with only the live service's one secure-websocket address added to its security policy — verified by live-notices.e2e.ts (a new notice shown without reloading) and supabase.test.ts in lib/live (the one address the content policy allows, nothing after it), b25a9c3 and 50d28b8, 2026-12-19 (2 pts) ^tsk-e4c688
- [x] Everything comes live by default; each person can move a kind to one daily summary, except "needs your answer" and "a clash with your change", which always come live — verified by settings.test.ts, daily.test.ts and write.test.ts (two kinds always live; the rest live or daily) and account-notices.e2e.ts, baa9e8a, 1c5f9a3 and 573ff28, 2026-12-19 (3 pts) ^tsk-faadcb
- [x] Tests need no network: an in-process signal stands in for Supabase's live service, and one browser test shows Ana's open page receiving Ben's change — verified by signals.test.ts (an in-process signal, no network) and live-notices.e2e.ts (Ana's open page receives Ben's change), baa9e8a and b25a9c3, 2026-12-19 (2 pts) ^tsk-372aa7
- [x] The Dashboard opens with three numbers at a glance and the team's last two weeks on the reader's documents: a bar a day, which names the documents worked on under a pointer, and the documents most worked on as links; Kairan's and the checker's own entries are left out — verified by activity.test.ts (the 14 days in the reader's own time zone, a change of the clocks skipping none; the busiest documents first) and read.test.ts (one update for a person, a document and a moment; Kairan's and the checker's own entries left out; for a team member only) and dashboard.e2e.ts (three numbers, a bar a day told in words to a screen reader, its documents under a pointer, the busiest as links), a88a424, 2026-12-23 (3 pts) ^tsk-2daef9
- [x] The Dashboard's notices are one row a document, the newest first, and opening a row marks the rest of that document's notices read, and nothing of another document — verified by groups.test.ts (one row a document, in the order of each one's newest notice) and read.test.ts (opening a row marks the rest of its document read, and nothing of another document), a88a424, 2026-12-23 (2 pts) ^tsk-0b2a6f

## Approach

The owner's rule, 2026-12-17: "everything that involves other team members should be caught by their agents real-time if they're up". So there is no list of kinds to keep up to date: any new kind of event others can see, comments included once [[Comments On A Change]] exists, is told live the same way. The event already says what happened; the same `record()` call works out whom to tell and writes their notices. After the commit, Kairan's server sends each of them a signal with no text on a private Supabase Realtime channel of their own. Whoever is listening (an assistant through [[Notices In The Assistant]], or an open page) then reads the list with the person's own key. Nothing stays running on Kairan's side. See [[ADR-0024 Live Notices To People And Their Assistants]].

## Dependencies

- Blocked by: [[Agent Access]] (the person's key that reads the list)
- Blocked by: [[Kairan Tools For Agents]] (`get_updates` sits beside `get_pending`)
- Clash notices need: [[Clash Check On Submit]], Phase 2

> [!warning] Risks
> - The pass for a private channel may not work without Supabase's own sign-in. Early sign: the spike.
> - Supabase caps live connections by plan: 200 at once on Free, 500 on Pro, 10,000 on Pro without a spending cap or Team (read 2026-12-17).
> - Noise on a busy document: the daily summary is the answer, and its default is a question for the trial.

## Related

- Theme: [[People And Agents]]
- From: [[Live Notices Through Agents]]
- Phase: 3, in [[ROADMAP]]
- Decisions: [[ADR-0035 Live Notices And Email On A Laptop]] · [[ADR-0036 Published Live Signals Through Supabase Realtime]] · [[ADR-0034 Assistants Work Through Personal Keys]]
