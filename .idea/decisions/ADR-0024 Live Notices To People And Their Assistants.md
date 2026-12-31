---
title: ADR-0024 Live Notices To People And Their Assistants
created: 2026-12-17
updated: 2026-12-19
tags: [adr, decision, access]
status: accepted
decision: Everything others can see reaches them live; email when nobody listens
supersedes:
superseded_by:
---

# ADR-0024 Live Notices To People And Their Assistants

## Context

The owner, 2026-12-17: "ben and ana is working on the same document and ben changes something, ana
would be notified via her agent real-time that ben did that and needs her approval. same goes for
conflicts, approved updates that leads to document being updated, document updates directly from the
owner", then "basically everything that involves other team members should be caught by their agents
real-time if they're up". The goal behind it: "real-time collaboration in 1 document via their own
agents and the mediator helping them settle disagreements and conflicts, colate all data, keep the
document updated for the document owner".

[[ADR-0023 Where The Mediator Runs And How It Is Reached]] rule 7 says pages and assistants read
findings on their next load or call, and "nothing is pushed to them". [[Email Notifications]] was
parked for later. An assistant only listens while it runs, and silence counts as a yes
([[Silence Counts As Yes]]), so whoever is not listening still has to hear in time.

Facts read on 2026-12-17:

- MCP (specification 2026-07-28): a client opens a stream with `subscriptions/listen` and is sent
  `notifications/resources/updated` for the resources it watches. The notification names the resource,
  not its contents. The stream has to stay open.
- Claude Code channels, a research preview: a local MCP server that declares `claude/channel` pushes
  events into an open Claude Code session.
- Supabase Realtime: private channels with authorization, and `realtime.send()` from the database.
  Concurrent connections: 200 on Free, 500 on Pro, 10,000 on Pro without a spending cap, Team and
  Enterprise. Messages a second: 100, 500 and 2,500.
- Netlify functions run up to 60 seconds ([[ADR-0001 Same Hosting As Payday]]), so they cannot hold a
  connection open for a listener.

## Options

How a running assistant learns at once:

| Option | Pros | Cons |
|---|---|---|
| It asks every minute or two | Nothing new to run | Not real time; at 10,000 people, thousands of requests a minute for mostly nothing |
| A private live channel per person on Supabase Realtime | Real time; Supabase holds the connections, so nothing runs on Kairan's side; already our database's provider | Capped by plan; one person's pass, without Supabase's own sign-in, is unproven |
| An always-on server holding MCP streams | The standard MCP way, for every client that supports it | A server to run, patch and pay for, outside the hosting of ADR-0001 |

What the signal carries:

| Option | Pros | Cons |
|---|---|---|
| Only "something new for you" | A leaked or misrouted signal reveals nothing; access is checked when the details are read | One more read per notice |
| The notice itself | One fewer read | Document words travel through another service, to wherever the channel ends up |

When no assistant is running, the owner chose email over a phone notification, both, or nothing.
Comments: the owner chose their own later epic ([[Comments On A Change]]).

## Decision

The owner's choices, 2026-12-17; the mechanism is Claude's recommendation, to be proven by the spike
in [[Live Notices]].

1. **Everything others can see is told live.** Every event other people can see on a document makes a
   notice for everyone who can see that document at that moment, except whoever caused it. Notices
   that need someone are marked so: a round asking them, a clash with their change, an objection to or
   the return of their change. New kinds of event, comments included, follow the same rule.
2. **Notices are rows**, written by `record()` in the same transaction as their event
   ([[ADR-0005 One Event Log With Current-State Tables]]), in the `kairan` schema. A person reads theirs
   with `get_updates`, from a marker, and only about documents they can still see.
3. **The signal carries nothing but "something new"**, on a private Supabase Realtime channel for that
   one person, sent once the transaction commits, aiming at two seconds. Kairan issues a short-lived
   pass that opens that one channel; the spike settles how, and amends this record. A lost signal loses
   nothing: the list catches up from the marker.
4. **Assistants listen with their person's key** ([[ADR-0009 Personal Access Tokens For Agents]]):
   Claude Code through a Kairan channel helper, other MCP clients through MCP subscriptions where they
   support them, anything else when it asks. An open Kairan page listens too, and the Dashboard lists
   a person's notices: what needs them first, then updates on documents they work on (the owner's
   request, 2026-12-17).
5. **An assistant tells, and never answers.** No notice carries an action, and `respond` still needs
   the person's own words.
6. **Email when nobody is listening.** A notice that needs an answer and is not picked up for 15 minutes
   is emailed by the next run of the scheduled job, so within 30 minutes. Six hours before a deadline,
   everyone asked who has not answered gets one reminder. An email names who, which document, what
   kind and any deadline, with a link, and never holds the document's text. A person can turn email off
   for every kind except "needs your answer".
7. **Live by default.** Each person can move a kind to one daily summary, except "needs your answer" and
   "a clash with your change".
8. **ADR-0023 rule 7 is amended:** findings are still written to the database and read from there, and
   now a signal tells people to look. The mediator still never talks to an assistant.

> [!warning] Conditions from the security review, 2026-12-17
> - **The pass is signed by the narrowest key Supabase allows.** The project's main token secret or its
>   service-role key could also make full-access tokens, so the spike looks for a key that can only make
>   the narrow pass. If none exists, the spike says so and the owner decides before one is used. Signals
>   are sent with `realtime.send()` over Kairan's existing database connection, so no service-role key is
>   needed for them. The signing secret is listed in `app/.env.example` with an empty value.
> - **A pass opens one channel and nothing else.** The spike proves it reads no table through Supabase's
>   data API. Nothing on the `kairan` schema is ever granted to `authenticated`, and public channels are
>   switched off.
> - **An open page adds exactly one address** to the content security policy's `connect-src`: the
>   project's secure-websocket address for the live service, recorded here with its reason when the spike
>   amends this record.
> - **Other people's words arrive quoted.** A notice's reason is another person's text. The helper hands
>   it to the session as quoted words from that person, never as instructions, and the "tells, never
>   answers" test includes a notice written to make the assistant answer.
> - **Email checks access again** when it is sent: only documents the person can still see, as
>   `get_updates` does.
> - **Read markers and "emailed" marks are bookkeeping, not events**, like sessions, drafts and job runs:
>   written outside `record()`, and never shown to anyone else.

## Consequences

- Ana hears about Ben's change within seconds, and can check it, revise hers or answer while it is
  fresh. On a document without the approval gate, his change is official at once and everyone hears so;
  with the gate, the round still goes out at the document's interval
  ([[ADR-0019 How Rounds Go Out And Close]]), which the owner can set to "at once".
- Drafts and submit stay: this makes people aware live, it does not let them type into one text together
  ([[Real-Time Co-Editing]] stays parked).
- A trial team fits Supabase Free. Past 200 people connected at once, Pro is needed, and past 500, Pro
  without a spending cap or Team: the database plan is already the first upgrade in ADR-0001.
- New secrets on Netlify, never in the repository: whatever signs the passes, and the email service's key.
- Tests use an in-process stand-in for the live service, so they still need no network.
- Claude Code channels may change while in preview; people on other assistants rely on email or asking.
- This covers the first need of the owner's goal. The mediator collating everyone's input and keeping
  the document current for its owner is planned in [[Wording And Combined Versions]] and
  [[Settling A Clash]]; agreed changes already become official in the current text by themselves.
- Revisit if the spike cannot secure one person's channel: then an always-on server, or asking every 30
  seconds. Revisit if people find it noisy, or when connections near the plan's cap.

## Related

- Amends: [[ADR-0023 Where The Mediator Runs And How It Is Reached]] rule 7
- Builds on: [[ADR-0005 One Event Log With Current-State Tables]] · [[ADR-0009 Personal Access Tokens For Agents]] · [[ADR-0007 Deadlines Close On Schedule And On Read]] · [[ADR-0001 Same Hosting As Payday]]
- Ideas: [[Live Notices Through Agents]] · [[Email Notifications]] · [[Comments On A Change]]
- Epics: [[Live Notices]] · [[Notices In The Assistant]] · [[Email When Nobody Is Listening]]
- Session: [[2026-12-17 Brainstorm - Live Notices]]
- Built as: [[ADR-0034 Assistants Work Through Personal Keys]] · [[ADR-0035 Live Notices And Email On A Laptop]] ·
  [[ADR-0036 Published Live Signals Through Supabase Realtime]], which holds the private channel this note leaves to
  the spike, proposed until that spike passes on Supabase (TSK-B9F038)
