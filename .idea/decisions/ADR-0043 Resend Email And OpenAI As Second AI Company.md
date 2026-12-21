---
title: ADR-0043 Resend Email And OpenAI As Second AI Company
created: 2026-12-21
updated: 2026-12-21
tags: [adr, decision]
status: accepted
decision: Resend sends Kairan's email; OpenAI is the second AI company
supersedes:
superseded_by:
---

# ADR-0043 Resend Email And OpenAI As Second AI Company

## Context

Two choices were left to the owner. [[Email When Nobody Is Listening]] (TSK-2B288C) needs an email
service: until one is chosen, the published site's mailer is a placeholder that refuses every email, and
on a computer the outbox page stands in ([[ADR-0035 Live Notices And Email On A Laptop]]).
[[ADR-0022 A Team AI Key From Six Companies]] lets a team save a key from six companies, but only
Anthropic has an adapter, so a saved key from any other company is never used, and
[[Own AI Key Per Workspace]] (TSK-1AA277) asks for a second company scored on the labelled set.

On 2026-12-21 the owner chose from options Claude put to them: Resend for email, OpenAI as the second
company. Kairan has no domain yet; it goes live on a `netlify.app` address.

## Options

Email:

| Option | Pros | Cons |
|---|---|---|
| Resend | Made for apps; one HTTP request per email; a free allowance | Sends to other people only from a verified domain |
| Postmark | Known for landing in the inbox | Paid after a small trial allowance |
| Amazon SES | Cheapest at volume | The most setup, in an Amazon account |
| Not now | Nothing to set up | Nobody without an open page or assistant hears anything |

Second AI company:

| Option | Pros | Cons |
|---|---|---|
| OpenAI | The key teams most likely already have | One more adapter and one more scoring run |
| Google Gemini | A good second choice | The same cost, fewer teams with a key |
| None for now | Nothing to build | Saved keys from five companies stay unused |

## Decision

**Email through Resend's HTTP API**, called with `fetch`, no SDK. Facts read from resend.com/docs and
resend.com/pricing on 2026-12-21:

1. One email is `POST https://api.resend.com/emails` with `Authorization: Bearer <EMAIL_API_KEY>`, a JSON
   body of `from`, `to`, `subject`, `html` and `text`, and a `User-Agent` header, without which Resend
   answers 403. The answer holds the email's `id`.
2. Every email carries an `Idempotency-Key` made from the notice and the kind of email, which Resend
   remembers for 24 hours, so a run that is retried after a timeout never sends the same email twice.
3. A refused or missing key (401, 403), an unverified domain or a test-only sender (403) stop the run as
   `MailRefused`: nothing is marked emailed, so nobody is lost. A rate limit or a spent daily or monthly
   quota (429) also stops the run, and the next run tries again. A 5xx is tried again by the next run.
4. Resend sends to other people only from a verified domain. Until Kairan has one, `EMAIL_API_KEY` stays
   unset on the published site and no email goes out; on a computer the outbox stands in, as now.
   `EMAIL_FROM` must be an address at the verified domain.
5. The free plan allows 3,000 emails a month and 100 a day, at 10 requests a second per account.

**OpenAI through its Responses API with Structured Outputs**, by the official `openai` package for Node,
whose version the lockfile pins. Facts read from developers.openai.com on 2026-12-21:

6. A check is `responses.create` with the same instructions and the same document data as Claude's, and
   `text.format` set to `json_schema` with `strict: true` and the same answer shape; it reads the output
   text and `usage.input_tokens` / `usage.output_tokens`. A `refusal` or an `incomplete` answer is a
   failed check, never an empty one.
7. The models to score, matching Opus, Sonnet and Haiku: `gpt-6.3-astra` ($8 in / $40 out per million
   tokens), `gpt-6.2-sol` ($2 / $10) and `gpt-6-luna` ($0.10 / $0.50), standard tier. Each is run with
   `reasoning.effort` at `medium`, the app's effort, which all three accept.
8. A team's OpenAI key is used only for an OpenAI model with a recorded passing score in
   `evals/mediator/scores.json`, as [[ADR-0040 Check Costs The Monthly Cap And The Team Key]] rule 9 sets
   for Claude, and goes only to `api.openai.com` (ADR-0022). Kairan's own key stays Claude's.
9. A 401, or a 429 whose code says the balance is spent, marks the team's key as failing with a fixed
   code, exactly as an Anthropic key's failure does; a plain rate limit is tried again.
10. Scoring OpenAI's models costs money on an OpenAI key, so it waits for the owner's yes, as Claude's
    scoring does.

## Consequences

- No email reaches anyone on the published site until the owner has a domain verified at Resend. The
  approval links of [[ADR-0044 Invite-Only Teams And Solo Accounts]] are shown to the site
  admin to send by hand until then.
- A team with an OpenAI key gets checks only after an OpenAI model passes the bar on the held-back set.
  Until then the Account page keeps saying the key is saved but not used.
- The prices here are read once and kept in `checks/prices.ts`; revisit them when either company changes
  its list.
- Revisit if Resend's free allowance is outgrown, or if no OpenAI model meets the bar.

## Related

- Epics: [[Email When Nobody Is Listening]] · [[Own AI Key Per Workspace]]
- Builds on: [[ADR-0022 A Team AI Key From Six Companies]] · [[ADR-0024 Live Notices To People And Their Assistants]] · [[ADR-0035 Live Notices And Email On A Laptop]]
