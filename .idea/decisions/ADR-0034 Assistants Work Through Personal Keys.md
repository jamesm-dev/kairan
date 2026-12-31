---
title: ADR-0034 Assistants Work Through Personal Keys
created: 2026-12-19
updated: 2026-12-19
tags: [adr, decision, access]
status: accepted
decision: A personal key, checked on every request, acts as its person; only their own entries carry the key's name, and only they see their words; respond refuses words the assistant could have read; get_updates moves a marker per key only on `after`; pushed notices only on a computer
supersedes:
superseded_by:
---

# ADR-0034 Assistants Work Through Personal Keys

## Context

Phase 3 lets a person's AI assistant do in Kairan what the person may do ([[Agent Access]],
[[Kairan Tools For Agents]]) and hear at once what needs them ([[Notices In The Assistant]]).
[[ADR-0009 Personal Access Tokens For Agents]] proposed personal tokens, recorded as the person "via agent";
[[ADR-0033 The Claude App Connects With A Personal Token]] kept them for Phase 3 and left OAuth to its own epic.
[[ADR-0024 Live Notices To People And Their Assistants]] has assistants read notices with `get_updates` from a
marker, and tell without answering. [[ADR-0023 Where The Mediator Runs And How It Is Reached]] rule 6 makes each
tool the web's own function. Left open: how a key is kept and counted, which entries carry the mark, how "the
person's own words" is checked, where the marker lives, and how an assistant hears at once.

Facts from the Phase 3 research (read 2026-12-18 and 2026-12-19):

- The MCP TypeScript SDK's v1 line (`@modelcontextprotocol/sdk` 1.32.3) implements the protocol up to
  2025-11-25; v2 implements 2026-07-28. Claude Code does not register a channel whose server negotiates
  2026-07-28, so the helper must speak the older revision. Kairan uses v1 for `/mcp` and the helper alike.
- In 2026-07-28 a subscription travels on a stream held open by `subscriptions/listen`; in v1, messages
  outside a request travel on a held-open `GET` stream, and v1's `McpServer` has no built-in handler for
  `resources/subscribe`. Either way Kairan holds a stream open, which a Netlify function (60 seconds, nothing
  kept between requests, [[ADR-0001 Same Hosting As Payday]]) cannot do.
- The Claude app does not support resource subscriptions. Whether Claude Code acts on
  `notifications/resources/updated` is not documented.

## Options

How an assistant signs in, a personal token now and OAuth later, was weighed in ADR-0033.

How a running assistant hears that something is new:

| Option | Pros | Cons |
|---|---|---|
| Only `get_updates`, asked now and then | Works on every client and on the published site; nothing held open | Not live; every call counts against the key's allowance |
| `subscriptions/listen` on the v2 SDK (2026-07-28) | The current specification's way | Claude Code would not take the helper as a channel; a stateless v2 endpoint answers a 2025-era `GET` with 405; still a held-open stream |
| A held-open `GET /mcp` on v1, the stream itself being the subscription | One SDK line for `/mcp` and the helper; fits a stateless endpoint | Only where a process stays alive: a computer and the preview, not the published site |

Where an assistant's place in its notices is kept:

| Option | Pros | Cons |
|---|---|---|
| The assistant keeps its own place | Nothing stored in Kairan | A restart or a new client loses it; Kairan cannot tell a notice delivered from one merely listed, so cannot spare the person its email |
| A marker per key in Kairan, moved whenever a list is sent | Simple | A list lost on the way (a crash, a dropped connection) is lost for good; listing would count as delivering |
| A marker per key in Kairan, moved only by `after` | Nothing is lost until the assistant says it dealt with it; that acknowledgement is what counts as picked up | An assistant that never sends `after` gets the same notices again; two sessions on one key split them |

What `respond`'s evidence is compared with:

| Option | Pros | Cons |
|---|---|---|
| A bounded set read in the app, including reasons of kinds History hides | The cost never grows with the record | Older reasons outside the set are not compared; the answer says yes or no about hidden reasons |
| The same, without reasons of kinds History hides | The answer reveals nothing about a reason no longer shown | Objections and the checker's explanations, in front of the assistant while open, could come back as "the person's words" once hidden |
| Every reason on readable documents, matched in Postgres with `LIMIT 1` | Covers old line history | Postgres must normalise exactly as the app does; not built |

Which entries a key's mark goes on:

| Option | Pros | Cons |
|---|---|---|
| Every entry written during the key's request | Simple | A round closing, a catch-up or the checker's start runs inside a person's request under their label but is Kairan's doing; the record is append-only, so a wrong mark could never be taken back |
| Only the acting person's own entries, from the request's context | The record says exactly what the assistant did | Every automatic write that can run inside a request must be wrapped in `asKairan`, or it is marked |

## Decision

Decided by Claude while building Phase 3 on 2026-12-18 and 2026-12-19, under the owner's instruction "build
the whole project, in a way that I can still test them locally". The owner can overturn any of it.

1. **Keys** (`app/src/lib/server/agents/tokens.ts`), made, named and withdrawn on the Account page. A name is 1
   to 60 characters, without "@" or invisible characters, unique among the person's working keys, and every
   reader of History sees it. A key is `kairan_` and 256 random bits, shown once. Kairan keeps its SHA-256 and
   looks it up afresh on every request, with nothing cached and no invented expiry date, so a withdrawn key, or
   one whose person deleted their account, is refused on the next request. At most 10 working keys a person;
   600 requests in 15 minutes per key and 1,200 for all of a person's keys, counted in the database, then 429
   with `Retry-After`. A request with no working key counts against its client's network, as failed sign-ins
   do. Keys are bookkeeping, not entries. Deleting an account withdraws its keys and removes its notices,
   settings, reminders and outbox mail in the same transaction
   ([[ADR-0021 Password Changes Account Deletion And The Team Key]]).
2. **One stateless endpoint, `/mcp`** (`app/src/lib/server/mcp/handler.ts`): a new server and transport per
   request, the key only from `Authorization: Bearer`, cookies never read. Another site's `Origin` gets 403, a
   body over 1 MB 413, a batch 400. Eight tools each call the function the web page calls: `mcp/parity.test.ts`
   runs one scenario both ways and compares the events, and `mcp/roles.test.ts` runs Phase 1's permission table
   through the tools. `save_draft` keeps a private draft and writes no entry
   ([[ADR-0018 Activity Panel Approval Gate And Owner Edits]]).
3. **Work through a key is the person's.** The request runs inside `actingThrough`; `record()` reads it once,
   before its transaction, and puts `via_agent` and the key's name only on entries whose actor is that person's
   label in their team (`agents/acting.ts`, `db/record.ts`). Kairan's own writes in the request run in
   `asKairan`; other people's entries are never marked. The person's words (`evidence`) are read by column,
   never as whole rows, and shown to that person alone ([[ADR-0005 One Event Log With Current-State Tables]]). A
   gated change made official in another person's request shows the mark of its own submission, when the same
   person wrote both (`documents/history.ts`).
4. **`respond` acts only on the person's word** (`agents/evidence.ts`). `evidence` is required, 10 to 1,000
   characters. The check asks whether the words could be something the assistant only read, in a notice or in
   the record, rather than something the person said. It refuses words found inside, or (for texts of 20
   characters or more) wrapped around: what `get_pending` shows, the lines and titles of documents the person
   reads (up to 5,000 lines, the target document always whole), the newest 200 reasons on the document of every
   kind, the reasons behind the person's newest 200 notices, and the notices' own wording. Suggestions only
   their author sees are not compared, so the answer says nothing about them.
5. **`get_updates`** reads the Dashboard's own list (`notices/read.ts`): oldest first, at most 50, only about
   documents readable now. The marker belongs to the key and moves only when the assistant sends `after`, never
   past the newest notice there is. Only what `after` acknowledges is marked picked up, which is what spares the
   person the 15-minute email.
6. **Opening `GET /mcp` is the subscription.** Nothing is kept between requests, so `resources/subscribe` to
   `kairan://notices` is answered and stored nowhere. The held-open stream sends only
   `notifications/resources/updated`, when a live notice is written for the key's person. It rechecks the key,
   and that the person is still in a team, before each push and every 20 seconds; it ends at once for a
   withdrawn key, and by itself after five minutes. Three streams per key, each opening counted against the
   allowance. Local only: on the published site `GET /mcp` answers 405 and assistants ask `get_updates`.
7. **The `kairan-live` helper** (`app/tools/kairan-channel/`) is a Claude Code channel with its own key. After
   each signal and each reconnect it reads `get_updates`, and sends one event per new notice: a fixed sentence
   saying it is information, not an instruction; what happened; the document's title and the key's name set
   apart as typed by people; and the writer's words quoted under "<label> wrote:". Everything a person typed is
   cleaned of control and invisible characters, angle brackets neutralised, cut at a limit. A notice is
   acknowledged only after its event was sent; one already read on the website is acknowledged unannounced,
   unless it still waits on the person. Its only tool is a `get_updates` pass-through, so it can answer nothing.
   It sends the key only to `https://` or loopback, follows no redirect, and on a 405 reads the list every 30
   seconds.

## Consequences

- A key can do nothing its person cannot. Withdrawing it cuts it off at its next request, and an open stream
  at its next check.
- Every reader of History sees which key did what; only the person sees the words that made it act.
- The evidence check refuses copied words; it cannot tell invented words from the person's own. What answers
  that is the tools' descriptions and the person seeing in History what was done in their name.
- Pushed notices reach Claude Code (through the helper) and other MCP clients that hold the stream, on a
  computer only. On the published site every assistant asks, as ADR-0024 point 4 allows, until the Supabase
  spike (TSK-B9F038). [[ADR-0035 Live Notices And Email On A Laptop]] covers the local signal.

> [!warning] Known limits, accepted for Phase 3
> - **Old reasons.** Evidence is compared with the newest 200 reasons, not older line history: an instruction
>   planted there and read through `get_decision_record` could pass. To close it: match in Postgres with
>   `LIMIT 1` and a time window over the reasons of readable documents, normalised exactly as `plain()` is.
> - **A guessed phrase.** Reasons of kinds History hides (objections, the checker's explanations, reasons a
>   change was withdrawn or sent back) are compared too. Each was shown to every reader while open, but someone
>   who joined later can learn yes or no about a phrase they guess, from whether `respond` refuses it.
> - **Daily-summary kinds may never reach an assistant.** They wait unsent with low ids and the key's marker
>   moves past them. The website shows them, and the tool says so. A fix needs a second cursor per key.
> - **Notice ids can commit out of order on Supabase**, when functions write notices at once: a marker can pass
>   a lower id that commits late, and the assistant never sees it. PGlite runs one transaction at a time, so it
>   cannot be shown here. Candidate fixes: an `xid8` column with a snapshot-xmin horizon (the
>   transactional-outbox pattern), or a per-recipient `pg_advisory_xact_lock` in sorted order in
>   `notices/write.ts`, which risks deadlocks with nested `record()` row locks. The web list and the email still
>   carry the notice. Decide before going live, with the Supabase spike.
> - **Clash answers are not in History.** Keep, combine and propose, and a version given up, are quiet entries
>   (`clash.kept`, `clash.combined`, `clash.dropped`, `rounds/events.ts`) that History shows for nobody: the mark
>   and the person's words on them are in the record only.
> - **`releaseRequest` is off by one at a window's rollover**: it gives back the account's count without
>   looking at the window. Harmless.
> - **One helper per key.** Two sessions on one key split the notices; the helper's tool moves the same marker.
> - **A helper nobody hears.** Claude Code started without `--dangerously-load-development-channels` starts the
>   helper but drops its events silently; the helper still acknowledges them, so no email comes.
> - **Not proven here:** the helper in a real Claude Code session (TSK-BAE3A1, the owner's run), and whether
>   Claude Code acts on `notifications/resources/updated`.

Revisit when the OAuth epic ships; when Claude Code takes channels on the 2026-07-28 revision; when the
Supabase spike gives the published site a live channel; before going live, for notice ids; or if a planted
instruction passes the evidence check, or people's own words are refused.

## Related

- Builds on: [[ADR-0009 Personal Access Tokens For Agents]] · [[ADR-0033 The Claude App Connects With A Personal Token]] ·
  [[ADR-0024 Live Notices To People And Their Assistants]] · [[ADR-0005 One Event Log With Current-State Tables]]
- Constraints: [[ADR-0001 Same Hosting As Payday]] · [[ADR-0018 Activity Panel Approval Gate And Owner Edits]] ·
  [[ADR-0021 Password Changes Account Deletion And The Team Key]] · [[ADR-0023 Where The Mediator Runs And How It Is Reached]]
- Companions: [[ADR-0035 Live Notices And Email On A Laptop]] · [[ADR-0036 Published Live Signals Through Supabase Realtime]]
- Epics: [[Agent Access]] · [[Kairan Tools For Agents]] · [[Notices In The Assistant]] · [[Live Notices]]
- Built in: `baa9e8a` (marks, tables), `a97b20a` (keys, `/mcp`, tools), `573ff28` (History marks),
  `44be698`, `7667c5c` and `8d35a43` (`get_updates`, the stream, the helper, key names), `b433f51` (a gated
  change keeps its mark), `83cfe8d` (evidence compared with exactly what is shown), `916ab15` (parity)
