---
title: ADR-0036 Published Live Signals Through Supabase Realtime
created: 2026-12-19
updated: 2026-12-19
tags: [adr, decision, access]
status: proposed
decision: The published site sends each person an empty signal on a private Realtime topic named by a keyed hash, opened by a five-minute pass from POST /notices/pass; built in code and switched off until the owner picks the signing key and the spike proves the policy
supersedes:
superseded_by:
---

# ADR-0036 Published Live Signals Through Supabase Realtime

## Context

[[ADR-0024 Live Notices To People And Their Assistants]] chose a private Supabase Realtime channel for each
person, opened by a short-lived pass Kairan issues, with the spike in [[Live Notices]] (TSK-B9F038) to settle
how. Its security review set conditions: the pass is signed by the narrowest key Supabase allows, and if none
is narrow enough "the spike says so and the owner decides before one is used"; a pass opens one channel and no
table; an open page adds exactly one address to the content policy's `connect-src`.
[[ADR-0035 Live Notices And Email On A Laptop]] covers a computer, where an in-process signal stands in. What
was left is the published half. It is built in code only, and stays off until the owner sets two settings and
approves a key and a policy on their Supabase project. Nothing here has been run against Supabase.

Facts from the Phase 3 research (Supabase documentation, read 2026-12-19):

- `realtime.send(payload, event, topic, private)` sends a broadcast from the database. It fails, with a
  warning, until some client has connected that day.
- Private channels need "Allow public access" switched off, and a `select` policy on `realtime.messages`,
  where row level security is already on. Policies are cached for the connection and checked again when a new
  token arrives in-band as `access_token`; someone whose access is revoked keeps receiving until their token
  expires or a new one is sent.
- No key signs for Realtime alone: every signing option is trusted by the Data API, Storage and Realtime alike.
- The socket address is `wss://<project>.supabase.co/realtime/v1/websocket?apikey=…`, with `vsn` `1.0.0` or
  `2.0.0`. The limits page gives Free 200 connections and 100 messages a second, Pro 10,000 and 2,500; the
  figures in ADR-0024's context are out of date. The `anon` and `service_role` keys are deprecated in early 2027.

## Options

Which key signs the pass:

| Option | Pros | Cons |
|---|---|---|
| The project's legacy JWT secret | Exists already; the one secret Supabase lets you take out | Signs `anon`, `service_role` and every user's token: the widest; "no longer recommended" |
| A new JWT signing key with an HS256 shared secret, set by hand | A single secret setting can hold it: what the code signs with today, as a placeholder | Once rotated in, the same power as above, and Supabase Auth then signs with it too; a standby key is not trusted; "not recommended for production" |
| A new JWT signing key, ES256 or RS256, imported | Asymmetric | Once rotated in, the same power: whoever holds it can mint any role |
| A custom OIDC issuer served by Kairan (third-party auth: asymmetric key with a `kid`, `role: authenticated`, short `exp`) | The narrowest found: Supabase reads only the public keys | Still trusted by the Data API, Storage, Realtime and Functions as `authenticated`; whether it can claim `service_role` is unknown; needs an HTTPS issuer and discovery document, so a deploy; billed per third-party monthly user beyond the quota; not in the Supabase CLI; a larger build than Phase 3 holds |

## Decision

Proposed, for the owner to confirm. Decided by Claude while building Phase 3 on 2026-12-18 and 2026-12-19,
under the owner's instruction "build the whole project, in a way that I can still test them locally". The
owner can overturn any of it. Built:

1. **The sink after commit** (`app/src/lib/server/live/supabase.ts`). Hung on `addSink`, so it runs only after
   the outermost `record()` transaction commits. For each person it sends one
   `realtime.send(payload => '{}'::jsonb, event => 'new', topic => …, private => true)` over Kairan's own
   database connection: no text, no service-role key. A failure is logged by its error code or kind only, never
   a topic or an id. A published request waits up to two seconds for its signals to leave
   (`app/src/hooks.server.ts`), and the two Netlify functions send on their own connection and wait the same
   before closing (`withLiveSignals` in `app/netlify/functions/tick.ts` and `check-background.ts`).
2. **The topic** is `kairan:` and HMAC-SHA256 of the account id under `LIVE_SIGNING_KEY`, in hex: nobody without
   the key can work out anyone's topic, or an account id from one.
3. **The pass** (`app/src/lib/server/live/pass.ts`) lasts five minutes and carries `role` and `aud`
   `authenticated`, `kairan_topic`, `iat` and `exp`; no `sub`. It is signed HS256 with `LIVE_SIGNING_KEY` as a
   placeholder, in `signPass` alone, which a custom issuer would replace and nothing else.
4. **`POST /notices/pass`** (`app/src/routes/notices/pass/+server.ts`) answers `{ url, topic, pass, expiresAt,
   lastsMs }` for the person the session names, or the personal key in `Authorization` when there is one
   ([[ADR-0034 Assistants Work Through Personal Keys]]), never anyone the request names; `no-store`. 401 signed
   out, 403 for a page of another site, the key's own refusals, and 404 whenever the live service is not set up.
5. **The browser client** (`app/src/lib/live/supabase.ts`) loads only when the layout says `live: 'supabase'`.
   It runs one connect at a time, joins its one private topic over `vsn=2.0.0`, beats every 25 seconds, and
   treats any `broadcast` on its topic as "something is new"; after a gap it reads the list again. It connects
   only to an address of the allowed shape and a topic starting `kairan:`. It renews the pass in-band as
   `access_token` a minute before it ends, timed from the pass's arrival with `lastsMs`, never from a clock: at
   least 30 seconds, and a pass claiming more than 15 minutes is not taken. A failure closes the old socket
   and retries, from 1 second up to 30; a 401 or 404 ends it for good.
6. **One address in `connect-src`**, set when the site is built (`connectSources` in `app/src/lib/live/address.ts`,
   used by `app/vite.config.ts`): exactly `wss://<project>.supabase.co`, only in the published build and only
   when `LIVE_WSS_URL` has exactly that shape. Anything else leaves `'self'`.
7. **Settings** (`app/src/env.ts`): `LIVE_SIGNING_KEY` at least 32 characters, as `JOB_SECRET`
   ([[ADR-0010 Background Jobs Answer Only To Kairan]]); `LIVE_WSS_URL` exactly `wss://<project>.supabase.co`.
   A wrong value stops start-up with an error that never repeats it. Both are empty in `.env.example`; without
   both, nothing live is used and the published site behaves as ADR-0035 describes.
8. **The key is the owner's choice, and nothing is used until they make it.** The narrowest option, the custom
   issuer, is a larger build than Phase 3. Importing `LIVE_SIGNING_KEY` into Supabase as a signing key is the
   widest usable option: whoever holds it can mint any role. It is not done before the owner says yes.

## Consequences

The policy, SQL and **not a migration** until the spike proves it, run by hand on a project holding nothing
real. Never add `ALTER TABLE … ENABLE ROW LEVEL SECURITY`: it is already on, and the statement fails with
`42501`. Nothing on the `kairan` schema is granted to `authenticated`.

```sql
create policy "kairan: a pass reads its own topic"
on "realtime"."messages"
for select
to authenticated
using (
  realtime.messages.extension = 'broadcast'
  and (select realtime.topic()) = (select auth.jwt() ->> 'kairan_topic')
);
-- No insert policy: nobody sends from a browser. Kairan sends with realtime.send over its own connection.
```

The spike (TSK-B9F038) must show:

1. The policy is accepted, and a pass for topic A receives A's signal and is refused topic B.
2. Which value goes in `apikey`. Then the publishable key goes in the address and the pass only in the join
   and `access_token`, so no bearer value lands in access logs.
3. Whether broadcasts arrive as binary frames under `vsn=2.0.0`, which the client would drop, and which `vsn`
   to use.
4. The pass reads no table through the Data API and no storage; what an `authenticated` pass reaches outside
   Realtime (GraphQL, Edge Functions, `postgres_changes`); that Supabase Auth sign-ups are off.
5. Whether Realtime accepts a pass with no `sub`, `iss` or `kid`, and whether it checks `aud` or `iss`.
6. Whether a third-party issuer, or the shared-secret key, can claim `role: service_role`.
7. The shape of the broadcast a client receives, the heartbeat's topic and event, and the join and
   `access_token` frames in the array form of `vsn` 2.0.0, all taken from the one example the docs give.
8. `realtime.send`'s signature beyond the named arguments, and whether a rolled-back transaction's message is
   delivered (the code sends only after commit).
9. That a lost first signal of the day loses nothing, the list catching up.
10. How long someone who signs out or loses access keeps the channel: until the pass ends, or the page asks
    again and is refused.
11. The time from send to receipt against the 2 seconds, and the caps of the plan in use.

Then the real address is recorded here with its reason, and ADR-0024 point 3 is amended.

> [!warning] Known limits
> - **The pass is in the address** (`apikey`) as well as the join, for five minutes, until the spike says what
>   `apikey` takes.
> - **Binary frames:** the client reads text frames only; the spike settles `vsn`.
> - **One round trip per person.** One `select realtime.send(…) from unnest(…)` waits for the spike to confirm
>   that a failed send only warns.
> - **One secret, two jobs.** `LIVE_SIGNING_KEY` names the topics and signs the passes. Not exploitable;
>   deriving two keys is a later option.
> - **A build without the address** writes `connect-src 'self'`. Where the browser refuses the socket by failing
>   it, each open tab asks for a pass about every 30 seconds; a server-side warning is a later option.
>   Where the `WebSocket` constructor throws instead, the listener stops for good on that page: the safe side.
> - **Set where it is built.** `LIVE_WSS_URL` must be set where the site is built, not only where it runs.
> - **Renewal from `onopen`.** The first renewal is timed from the socket opening, so a slow handshake uses
>   part of the minute's margin, and browsers slow timers in long-hidden tabs. The channel can lapse; it
>   recovers by itself.
> - **A join that keeps dropping.** The retry wait goes back to one second each time a join succeeds. If
>   Supabase, or anything between, accepts the join and closes soon after, each open tab reconnects about once
>   a second, asking for a pass and reading its list each time: two billed calls a second per tab once
>   published. Only the live service misbehaving can cause it. Fix before switching on: reset the wait only
>   after a connection has stayed up a minute, or keep 30 seconds between pass requests.
> - **Up to five minutes after sign-out** or lost access, a signal can still arrive. It carries nothing.

Published, open pages hear within seconds once this is on; until then they catch up when they next load.
Assistants on the published site still ask `get_updates`: Netlify functions cannot hold an MCP stream. Revisit
if the spike cannot secure one person's channel (ADR-0024 then names an always-on server, or asking every 30
seconds), if Supabase offers a key that signs for Realtime alone, when connections near the plan's cap, or when
the owner picks a key other than the placeholder.

## Related

- Will amend, once the spike accepts it: [[ADR-0024 Live Notices To People And Their Assistants]] point 3
- Companions: [[ADR-0035 Live Notices And Email On A Laptop]] · [[ADR-0034 Assistants Work Through Personal Keys]]
- Constraints: [[ADR-0001 Same Hosting As Payday]] · [[ADR-0010 Background Jobs Answer Only To Kairan]]
- Epics: [[Live Notices]] · [[Notices In The Assistant]]
- Built in: `50d28b8`
