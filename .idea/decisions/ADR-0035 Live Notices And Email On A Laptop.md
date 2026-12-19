---
title: ADR-0035 Live Notices And Email On A Laptop
created: 2026-12-19
updated: 2026-12-19
tags: [adr, decision]
status: accepted
decision: On a computer an in-process signal and a server-sent-events stream stand in for the live service, and an outbox page stands in for the email service; the published halves wait for the Supabase spike and an email service the owner picks
supersedes:
superseded_by:
---

# ADR-0035 Live Notices And Email On A Laptop

## Context

[[ADR-0024 Live Notices To People And Their Assistants]] chose a private Supabase Realtime channel per
person for live signals, and email for a notice that needs someone and is not picked up. Both need things the
owner has not said yes to yet: the spike that proves one person's pass (TSK-B9F038, on their Supabase project,
which needs a public HTTPS address) and an email service with a sending address (TSK-2B288C). ADR-0024 already
had tests use an in-process stand-in for the live service, so that they need no network.

On 2026-12-18 the owner asked Claude to "build the whole project, in a way that I can still test them
locally", and for email chose "A local outbox page": no sending service until going live. The owner wants to try
everything on `pnpm dev` without making accounts or paying; they pay for nothing they have not chosen
([[ADR-0025 Checks Run Before Each Push Not On GitHub]]: "i dont want to pay for anything"), and a deploy costs
credits ([[ADR-0001 Same Hosting As Payday]]).

So [[Live Notices]] and [[Email When Nobody Is Listening]] had to work end to end on one computer, with no
account and no network, while the published site waits.

## Options

How an open page, and an assistant's stream, hear about it on a computer:

| Option | Pros | Cons |
|---|---|---|
| Supabase Realtime on the computer too | The same path as the published site | The network, the owner's project and a signing key nobody has chosen yet; tests would need the network, which ADR-0024 ruled out |
| The page asks every minute or two | Nothing new to run | Not live: ADR-0024 turned it down for the same reason |
| A signal inside the server process, and a server-sent-events stream from that process | Live on any computer, nothing to sign up for; the same hub the tests use | Reaches only listeners in the same process; a Netlify function cannot hold the stream |

What a computer does with an email:

| Option | Pros | Cons |
|---|---|---|
| A real email service now | Real inboxes, as published | An account, a key, a sending domain and the owner's yes (TSK-2B288C), with addresses to confirm before anything is sent |
| A local outbox page (the owner's choice) | Every email the job would send, readable at once, nothing leaving the computer; the same job as published | Says nothing about delivery or spam filters |

## Decision

Decided by Claude while building Phase 3 on 2026-12-18 and 2026-12-19, under the owner's instruction "build
the whole project, in a way that I can still test them locally", with their choice of the outbox page. The
owner can overturn any of it. ADR-0024 stands; this records what stands in for its two services on a computer.

1. **The signal is in-process** (`app/src/lib/server/live/signals.ts`). After the outermost `record()`
   transaction commits, `publish()` tells each person with a new live notice that something is new, with no
   text and no kind. It never throws, never delays the change, and never fires on a rollback. Its hub lives on
   `globalThis`, so the dev server reloading a module loses nobody listening. A sink can hang on it: the
   published one is in [[ADR-0036 Published Live Signals Through Supabase Realtime]].
2. **An open page listens on `/notices/stream`** (`app/src/routes/notices/stream/+server.ts`): server-sent
   events for whoever the session cookie names, never anyone the request names; 401 without a session, 404 on
   the published site. It sends `new` with no data, a quiet line every 20 seconds, and ends after ten minutes;
   the page then opens another and reads its list again, so a lost signal loses nothing. A hidden tab reads its
   list only once it is shown (`app/src/lib/live/listen.ts`). The same hub feeds an assistant's `GET /mcp`
   stream ([[ADR-0034 Assistants Work Through Personal Keys]]).
3. **Signing out.** The page that signs out leaves the signed-in pages, and its stream closes with them. A stream
   already open in another tab is not cut: it runs out its ten minutes, saying only "something is new". When it
   ends, the page asks once whether it is still signed in, and a 401 stops it from opening another.
4. **Email after 15 minutes, and 6 hours before a deadline** (`app/src/lib/server/email/sweep.ts`). Each run of
   the scheduled job emails a notice that needs the person, written in the last 24 hours, that no page,
   assistant or opening picked up within 15 minutes. The minutes count from when the notice was written
   (`notice.created_at`, migration 0016), not from its entry's own time. It also reminds everyone asked who has
   not answered once a deadline is less than 6 hours away, once per person, document and deadline. Only what
   still needs the person is sent, by the notice list's own rule (`stillWaiting` in `notices/read.ts`), and only
   while they can still read the document, asked again at send time. One email per person per run, notices and
   reminders together. Each notice is claimed before it is sent, so two runs cannot both send it, and a failed
   send gives the claim back. An email names who, which document, what kind and any deadline, links to the
   document and to `/account#notices`, and never holds a step's text or a reason (`app/src/lib/email.ts`).
5. **On a computer the job runs every minute**, in the dev server and the preview, never in a test, and only with
   the in-process database (`startLaptopTick` in `app/src/lib/server/jobs/jobs.ts`). Published, Netlify runs it
   every 15 minutes (`app/netlify/functions/tick.ts`).
6. **The outbox page, `/dev/outbox`** (`app/src/routes/dev/outbox/`), lists newest first what the computer would
   have sent: to whom, the subject, the body and the link. "Run the email job now" runs the same job; "Run it as
   if later" runs it with the clock moved on, up to a week, for the emails and reminders only, never the data.
   It answers 404 on the published site, and on a computer pointed at a real Postgres, so real notices are never
   marked as emailed into an outbox nothing sends from. One place picks the mailer
   (`app/src/lib/server/email/mailer.ts`): the outbox on a computer; published with `EMAIL_API_KEY`, a
   placeholder that refuses and marks nothing; published without it, no email at all.
7. **The daily summary** (`app/src/lib/server/notices/daily.ts`). A notice of a kind the person moved to the
   daily summary sends no signal, and while it waits it is neither sent to assistants nor emailed. At the first
   run at or after 08:00 UTC, everything collected before that hour is marked summarised and each person gets one
   signal: the notices then show on their list, and one that needs them starts its 15 minutes from then.
8. **Notice settings**, under Account, "Notices" (`app/src/lib/server/notices/settings.ts`). With nothing saved,
   every kind comes live and email is on; only notices that need the person are ever emailed. A person can move
   a kind to the daily summary, or turn its email off, except that "needs your answer" and "a clash with your
   change" always come live, and "needs your answer" always emails. The service refuses a locked choice, and the
   table's own checks refuse it as a last line.

## Consequences

- Everything in [[Live Notices]] and [[Email When Nobody Is Listening]] can be tried on `pnpm dev`, with no
  account, no network and nothing to pay. Browser tests show Ana's open Dashboard showing Ben's change within 2
  seconds with no reload (`tests/live-notices.e2e.ts`), and exactly one email 16 minutes later, never a second
  (`tests/outbox.e2e.ts`).
- The 2 seconds are a computer's figure. The published figure waits for the spike.
- On the published site nothing is live and nothing is emailed until the spike and an email service land: a page
  shows what is new when it next loads, and an assistant when it asks.
- Each page's layout reads the person's newest unread notice on every navigation: a few indexed queries a
  click, accepted.

> [!warning] Known limits
> - **One process only.** A signal reaches listeners in the process that committed the change. A second server
>   process, or a Netlify function, hears nothing from it: that is what ADR-0036 is for.
> - **An open stream outlives sign-out** in another tab by up to ten minutes. It carries no text.
> - **Picked up without being seen.** Loading a page marks the newest notice picked up, also on a not-found
>   page, where the bar is hidden, and in a tab first opened in the background; that notice is then not emailed.
> - **A signal in the first second.** One that comes between the page being rendered and its stream opening
>   (about a second) waits for the next signal, or for the reconnect ten minutes later.
> - **The daily summary's hour**, 08:00 UTC for everyone, is a default the owner has not chosen. Daily-summary
>   kinds may never reach an assistant (ADR-0034, known limits).
> - **The job needs the in-process database.** A computer pointed at a real Postgres sends no email, runs no
>   daily summary and has no outbox page.
> - **The outbox shows what would be sent**, not what an inbox or a spam filter would do with it.

What stays for going live:

- **A real email service**, TSK-2B288C, with the owner's yes, plugged in at `mailer.ts` alone. From the build
  notes: send with an idempotency key; treat an unknown outcome as sent; pass the address as the service's own
  recipient field and refuse addresses with line breaks; keep the service's errors out of logs; confirm addresses
  before real sending; and if it goes live within 24 hours of migrating 0015 and 0016 onto real data, mark the
  old notices emailed first. Migrations 0015 and 0016 reach Supabase together.
- **Published live signals** on Supabase Realtime: [[ADR-0036 Published Live Signals Through Supabase Realtime]], proposed until the spike (TSK-B9F038)
  and the owner's choice of signing key.

Revisit if the trial finds notices noisy (the daily summary is ADR-0024's answer), if people want the summary at
another hour, or if a computer ever runs Kairan in more than one process.

## Related

- Builds on: [[ADR-0024 Live Notices To People And Their Assistants]] · [[ADR-0005 One Event Log With Current-State Tables]] ·
  [[ADR-0007 Deadlines Close On Schedule And On Read]]
- Constraints: [[ADR-0001 Same Hosting As Payday]] · [[ADR-0025 Checks Run Before Each Push Not On GitHub]]
- Companions: [[ADR-0034 Assistants Work Through Personal Keys]] ·
  [[ADR-0036 Published Live Signals Through Supabase Realtime]]
- Epics: [[Live Notices]] · [[Email When Nobody Is Listening]] · [[Notices In The Assistant]]
- Built in: `baa9e8a` (notices, signals), `1c5f9a3` (email, outbox, daily summary, settings), `b25a9c3` (notice
  list, local stream), `24eb413` (email only what still needs the person), `573ff28` (settings on the Account page)
