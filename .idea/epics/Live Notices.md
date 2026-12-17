---
title: Live Notices
created: 2026-12-17
updated: 2026-12-17
tags: [epic, access]
status: planned
theme: People And Agents
phase: 3
sources: [Live Notices Through Agents]
---

# Live Notices

## Outcome

Within two seconds of anything on a document that involves other team members, Kairan signals each of them on a channel only they can join, and their list of notices, on their Dashboard and through their assistant, says what happened.

## Acceptance criteria

- [ ] A one-day spike settles how a person's private live channel is secured without Supabase's own sign-in: a pass Kairan signs, with the narrowest key Supabase allows, opens only that person's channel and no table, a signal arrives within 2 seconds, and the result (the key, its empty entry in `.env.example`, the one address added to the page's security policy) is written into ADR-0024 (3 pts) ^tsk-b9f038
- [ ] Every event other people can see on a document makes a notice for everyone who can see that document at that moment, except whoever caused it; notices that need someone are marked so (a round asking them, a clash with their change, an objection to or return of their change). Proven for each kind of event, and nobody without access is told (5 pts) ^tsk-c0dd7b
- [ ] Notices are written by `record()` in the same transaction as their event, in a new table in the `kairan` schema, by a migration; read markers and "emailed" marks are bookkeeping written outside `record()`, as sessions and drafts are (2 pts) ^tsk-5a77bb
- [ ] `get_updates` returns a person's notices since a marker, each with who, what, why and any deadline, only about documents they can still see, and moves the marker; the Dashboard reads the same list (3 pts) ^tsk-4d2a02
- [ ] The Dashboard shows a person's notices, from the same list as `get_updates`, so only about documents they can still see (a test shows someone who lost access sees nothing about that document). First comes what needs them (a round asking them, a clash with their change, an objection to or the return of their change), each with its deadline. Then come updates on documents they work on (created, drafted, changed, were asked about or own), newest first, unread marked. Opening one marks it read, for that person alone and only on their own notices; updates on other documents they can see are one tap away, and the list updates while the page is open (3 pts) ^tsk-5a4017
- [ ] Once the transaction commits, a signal carrying no document text reaches the person's private channel within 2 seconds; another person's pass cannot join it; a lost signal loses nothing, because the list catches up from the marker (5 pts) ^tsk-b3dbc5
- [ ] An open Kairan page shows a new notice without reloading, with only the live service's one secure-websocket address added to its security policy (2 pts) ^tsk-e4c688
- [ ] Everything comes live by default; each person can move a kind to one daily summary, except "needs your answer" and "a clash with your change", which always come live (3 pts) ^tsk-faadcb
- [ ] Tests need no network: an in-process signal stands in for Supabase's live service, and one browser test shows Ana's open page receiving Ben's change (2 pts) ^tsk-372aa7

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
