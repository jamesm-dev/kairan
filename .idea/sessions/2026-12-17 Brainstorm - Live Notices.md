---
title: 2026-12-17 Brainstorm - Live Notices
created: 2026-12-17
updated: 2026-12-17
tags: [session, brainstorm, access]
status: active
---

# 2026-12-17 Brainstorm - Live Notices

A short capture for `/epic`, not a full session: one idea from the owner, with three choices they made.

## Intent ledger

- **Real goal:** in the owner's words, "real-time collaboration in 1 document via their own agents and
  the mediator helping them settle disagreements and conflicts, colate all data, keep the document
  updated for the document owner". This capture covers its first need: nobody misses anything on the
  document that involves them, and people react while it is fresh, through their own assistant first.
- **Success in 6 months:** in the trial team, people answer rounds because they were told within
  seconds, and no silent yes comes from someone who was never told.
- **Binding constraint:** hosting stays Netlify and Supabase with nothing kept running on Kairan's
  side ([[ADR-0001 Same Hosting As Payday]]), and an assistant only listens while it runs.
- **Explicitly not:** editing a document together live ([[Real-Time Co-Editing]] stays parked: drafts
  and submit remain), and comments, which get their own later epic.
- **Corrections from the user:** "I want this real-time if possible so team members can immediately
  adjust things or add comments, check them". Then: "if team member has comments, it should also be
  real-time. basically everything that involves other team members should be caught by their agents
  real-time if they're up" — so the rule is every event others can see, not a list of kinds. Later the
  same day: "user should be able to see their notification/things that need their attention/updates
  about the documents they're working on on the dashbaord" — so the Dashboard leads with what needs
  them, then updates on documents they work on (TSK-5A4017 in [[Live Notices]]).

## Ideas produced

People And Agents:
- [[Live Notices Through Agents]] — the owner's: signal a person the moment something concerns them,
  and their assistant tells them. 5 / 4 / 3.
- [[Email Notifications]] — extended, not re-proposed: parked until today, now the fallback when no
  assistant is running. 4 / 2 / 4.

Agreeing On Changes:
- [[Comments On A Change]] — the owner's: comment on a change without agreeing or objecting. 3 / 3 / 2,
  seed.

## Decisions

- The owner's choices, 2026-12-17: comments become their own epic later; email reaches a person when
  no assistant is running; everything goes into Phase 3.
- Recorded in [[ADR-0024 Live Notices To People And Their Assistants]], which amends
  [[ADR-0023 Where The Mediator Runs And How It Is Reached]] rule 7.
- Epics: [[Live Notices]] · [[Notices In The Assistant]] · [[Email When Nobody Is Listening]].

## Next steps

- [ ] Run the one-day spike at the start of [[Live Notices]].
- [ ] Decide the sending address for email (is kairanhq.com owned?).
- [ ] Shape [[Comments On A Change]] once live notices are in use.

Up: [[INDEX]]
