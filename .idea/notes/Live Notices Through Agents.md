---
title: Live Notices Through Agents
created: 2026-12-17
updated: 2026-12-17
tags: [idea, access]
status: committed
theme: People And Agents
horizon: next
impact: 5
effort: 4
confidence: 3
epic: Live Notices
---

# Live Notices Through Agents

The owner's idea, 2026-12-17: "ben and ana is working on the same document and ben changes something,
ana would be notified via her agent real-time that ben did that and needs her approval. same goes for
conflicts, approved updates that leads to document being updated, document updates directly from the
owner", "so team members can immediately adjust things or add comments, check them". And the same day:
"user should be able to see their notification/things that need their attention/updates about the
documents they're working on on the dashbaord".

## Pitch

The moment something on a document concerns a person (a change waiting for their answer, a clash, a
change made official, an owner's edit), Kairan signals them, and their running assistant tells them
within seconds. The signal carries no text: the assistant fetches what happened with its person's key.

## Why it might work

- Every one of those moments is already an event in the record ([[ADR-0005 One Event Log With Current-State Tables]],
  [[ADR-0019 How Rounds Go Out And Close]] rule 9), so deciding whom to tell needs no second source of truth.
- Silence counts as a yes: being told in time is what makes that fair ([[Silence Counts As Yes]]).
- Supabase, already hosting the database, has a live-connection service with private channels, so nothing
  needs to stay running on Kairan's side ([[ADR-0001 Same Hosting As Payday]]).
- Claude Code can show pushed events in an open session through channels, a research preview.

## Why it might not

- An assistant only listens while it runs: a closed laptop hears nothing, so email has to back it up
  ([[Email Notifications]]).
- Few assistants show pushed events yet. MCP has subscriptions, but support varies by app.
- Live connections are capped by plan: 200 at once on Supabase Free, 500 on Pro, 10,000 on Pro without
  a spending cap or Team (read 2026-12-17).
- Kairan does not use Supabase's own sign-in, so letting one person, and only that person, join their
  channel needs a pass Kairan issues. Unproven.
- Too many notices become noise: a busy document must be able to wait for a daily summary.

> [!warning] Riskiest assumption
> A private per-person channel on Supabase can be secured with a pass Kairan signs, without moving
> sign-in to Supabase.

## What would raise confidence

- [ ] A one-day spike: a pass for one person's channel, refused for another's, and a signal arriving
      within two seconds of the event.
- [ ] Try a Claude Code channel helper against a local Kairan.

## Related

- Theme: [[People And Agents]]
- Builds on: [[MCP Server For Agents]] · [[Silence Counts As Yes]] · [[Batched Approval With Deadlines]]
- Backed by: [[Email Notifications]]
- Tension with: [[ADR-0023 Where The Mediator Runs And How It Is Reached]] (rule 7: nothing is pushed)
- Next to: [[Comments On A Change]]
- Session: [[2026-12-17 Brainstorm - Live Notices]]
