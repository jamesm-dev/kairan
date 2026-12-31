---
title: ADR-0042 The Phase 5 Security Review
created: 2026-12-20
updated: 2026-12-21
tags: [adr, decision, security]
status: accepted
decision: Before a team outside the project relies on Kairan, the whole app was audited in three areas for concrete ways to break it; every serious and moderate finding and the cheap low ones are fixed with a test each, and what is left is accepted here with its reason
supersedes:
superseded_by:
---

# ADR-0042 The Phase 5 Security Review

## Context

[[Safe To Rely On]] asks for "a security review of sign-in, invites, tokens and access" with no open serious
finding (TSK-78C2C6), and Phase 5 cannot finish without it ([[ROADMAP]]). Since Phase 1 a security reviewer has
read every commit before it is made, but it reads one change at a time: a weakness that lies between changes, or
in code nobody changed since, is outside what it sees.

## Options

| Option | Pros | Cons |
|---|---|---|
| Audit the whole app as it stands, in parts, and fix what it finds before the phase ends | Reads what the per-commit review cannot; free; done before any real team arrives | Done by the same kind of reviewer that wrote the code; can miss what an outsider would try |
| Rely on the per-commit reviews | No extra work | Misses weaknesses between changes, as this audit showed |
| An outside penetration test | Independent, and tries the live site | Costs money, and needs a published site, which does not exist yet |

## Decision

Decided by Claude while building Phase 5 on 2026-12-20, under the owner's instruction to build the whole app.
The owner can overturn any of it.

1. **The audit read the whole app at 711e2bc in three parts**, each by its own reviewer with the same brief: for
   each finding, a severity, the place, a concrete way to trigger it, the smallest fix and a test. Serious means an
   outsider or a member can read, change or delete what they must not, sign in as someone else, get a secret, or
   spend money past a limit without bound. The parts:
   - accounts and sign-in: sign-in and its timing, sessions and their cookie, sign-up, password change, recovery
     codes, account deletion, access reset links, invites, rate limits, security headers;
   - access and documents: every route and form action, documents, owners and overrides, sharing, downloads, the
     Team, Costs and Full copy pages, assistants' keys and the MCP endpoint, live signals, the email outbox;
   - data, keys and money: the full copy and its restore, the team's own key, costs and limits, the worker and
     the scheduled job, what reaches the clash checker, the database connection.
2. **Fixed, each with a test that failed before**, in 7402ba2 (accounts), cda4fed (access) and 443ae7d (data and
   money); each fix was reviewed twice before it was made:

   | Finding | Severity | Fix |
   |---|---|---|
   | A Claude answer that could not be read (cut off at the token limit, or refused) was never counted, so no limit stopped those calls; anyone who signs up could make them | serious | Every call's tokens are counted before its answer is read, and a call that times out or loses its connection is counted at the most it could cost; a cut-off, refused or timed-out answer fails at once, not five times; an input too large to be answered in the time a call has makes no call, and the page says so; calls time out before the worker's lease ends (C1) |
   | A sign-in already under way survived a password change, a recovery code and an access reset, with a working session; a password change or a deletion under way could overwrite a reset made meanwhile | moderate | A session is made, and a password changed, only while the password is still the one just checked (A1) |
   | Whole-team zips and PDF and Word downloads had no rate limit | moderate | 30 heavy downloads per person per 15 minutes, counted before anything is read (B1) |
   | Assistants' keys outlived a password change and a recovery code | low | The same "withdraw my assistants' keys" choice as the reset page, on by default (A2) |
   | The reset page's answer with the new codes could be cached on its script path | low | `no-store` on that page's every answer (A3) |
   | An open reset link outlived the member's own password change or recovery | low | Both withdraw it, with an entry in the team's record (A5) |
   | A personal invite kept the address of an account deleted after using it | low | The address is replaced on deletion; the privacy page says so (A, carried) |
   | Ids typed in capitals: an owner named again wrote a second entry and asked again, and a built-in role's confirmation could be skipped | low | Typed ids are compared lower-cased (B2, B4) |
   | An assistant tool could write its own text into the server log | low | A line that is not an id is not looked up (B3) |
   | The full copy's size estimate could be several times too small before reading a table | low | The estimate counts names, punctuation, escapes and what is written (C2) |
   | Who paid for a check could be rewritten after it had spent money | low | A check's payer never changes once it has spent; the work is queued again for the new payer (C3) |
   | Full copies were not throttled | low | One copy per team every 10 minutes, ten a day (C4) |
   | A finding's reason had no length limit | low | 1,000 characters |

3. **Accepted, with the reason:**
   - Sign-in shows whether an address has an account, because sign-up has to; slowed per client.
   - Someone who knows an address can slow that person's sign-in ([[ADR-0021 Password Changes Account Deletion And The Team Key]] rule 1).
   - A password change or recovery code writes an entry in the team's record when it withdraws an open reset link,
     so the team owner sees why the link went away. With no open link it writes nothing, as before.
   - A reset link the team owner makes in the same instant as the member's own password change can stay open: the
     owner could make it a moment later anyway.
   - Heavy downloads are counted in fixed 15-minute windows, so up to 60 can pass across a window's edge. The count
     is kept under a hash of the account id and stays after the account is deleted, like an assistant key's.
   - On Claude, a check of more than 233 changed steps is not made, and the automatic tidy-up pass is not offered for
     a document above about 15 KB of text with its step ids. Both say so on the page. The sizes assume Claude
     writes at least 50 tokens a second within a call's 140 seconds; a faster model can raise them.
   - Placing and sharing still work on an archived document: only the team owner can, and they can restore it
     anyway ([[ADR-0029 Archiving A Document]] freezes only the text).
   - Files the host serves directly (scripts, styles, icons) do not carry the security headers the pages do; none
     of them is a page.
   - The session cookie has no `__Host-` prefix and sessions renew while used, with no absolute lifetime; the
     per-address failure count is kept after an account is deleted.
   - Assistants' keys have no scopes ([[ADR-0034 Assistants Work Through Personal Keys]]), and the live-notice pass stays
     off until the owner chooses its signing key ([[ADR-0036 Published Live Signals Through Supabase Realtime]]).
   - A database that is neither Supabase nor this computer is reached with encryption but no certificate check;
     only a restore pointed at such a database is affected.
   - Several workers can pass a limit by what they were already running: at worst about $23 at once, typically
     cents ([[ADR-0040 Check Costs The Monthly Cap And The Team Key]] rule 6).
   - If whoever runs Kairan switches the checker while a check is being retried, what that check already spent on
     Claude is priced as the practice checker's.
   - Anyone can sign up, and each new account gets a team with its own cap, so one person with several addresses
     can use up the site ceiling; whoever runs Kairan sets the ceilings (ADR-0040).

## Consequences

- No serious finding is open. The one serious finding was a way to spend the owner's money with no limit
  stopping it; it is closed before any key is on a published site.
- The review was done by the same kind of reviewer that wrote the code. An outside test of the live site is
  still worth paying for before a team relies on it at scale.
- Before a key goes on the published site, the owner should also set a monthly spend limit on the AI company's
  own account, so a mistake in Kairan's count can never cost more than that.
- Revisit before publishing, when the site gets an email service, and whenever sign-up is opened wider.

## Related

- Answered in part by: [[ADR-0044 Invite-Only Teams And Solo Accounts]] (2026-12-21: a team starts only from an invite or an approved request, and a solo account runs no checks)
- Epic: [[Safe To Rely On]]
- Amends: [[ADR-0003 Password Sign-In And Invite Links]] · [[ADR-0021 Password Changes Account Deletion And The Team Key]] · [[ADR-0041 Access Reset Links]]
- Builds on: [[ADR-0040 Check Costs The Monthly Cap And The Team Key]]
- Companions: [[ADR-0039 A Full Copy Of A Team And Its Restore]]
