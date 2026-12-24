---
title: ADR-0049 The Pre-Release Security Review
created: 2026-12-24
updated: 2026-12-24
tags: [adr, decision, security]
status: accepted
decision: Before release, the whole app was audited again with large teams' governance in mind; a way into an account is now added only by its person and taken back whole, a verified sign-in wins over an unchecked address after a confirmation, and every other finding is fixed with a test or accepted here
supersedes:
superseded_by:
---

# ADR-0049 The Pre-Release Security Review

## Context

Every phase is built, and [[ADR-0042 The Phase 5 Security Review]] closed the last audit with nothing serious
open. On 2026-12-24 the owner asked for the whole codebase to be checked again, with "governance and security
compliance for the big teams or enterprise" first. A large team asks more than whether a stranger can get in: it
asks who can add a way into an account, whether taking an account back leaves nothing behind, and whether the
record holds even against the app itself.

## Options

| Option | Pros | Cons |
|---|---|---|
| Audit the whole app again, fix what can be fixed before release, plan the rest as a phase after it (Claude's recommendation, the owner's choice) | Release waits only for fixes; what large teams need next is planned, not lost | The audit is again by the same kind of reviewer that wrote the code |
| Fix the findings and leave governance for later, unplanned | Least work now | What large teams ask for has no place in the plan |
| An outside penetration test first | Independent | Costs money, and needs a published site, which does not exist yet |

For an address that a password account holds but nobody ever showed to be its own, and that Google or GitHub
now shows to be the person's:

| Option | Pros | Cons |
|---|---|---|
| Refuse, as [[ADR-0045 Sign-In With Google And GitHub]] rule 5 does | Simple | Whoever signs up first with someone's address keeps it from its real owner for good |
| A verified sign-in wins, after a confirmation (the owner's choice) | The address goes to the person a provider showed owns it | Whatever the earlier holder made stays in the account |
| Check every address by email at sign-up | Nobody holds an unchecked address | Needs a working email service, which the published site does not have yet |

## Decision

The owner chose on 2026-12-24: audit again, fix before release, a verified sign-in wins, and the large-team needs
become a new phase after release. The details below were decided by Claude under the owner's instruction to build
the whole app; the owner can overturn any of it.

The audit read the app at 3fe5fe0 in four parts, each by its own read-only reviewer, and every finding below was
checked again by hand before it was kept: sign-in and accounts; access to documents and teams; data, keys and the
platform; and governance for large teams. `pnpm audit --prod` found nothing. Fixed, each with its test:

1. **Adding a way in needs the person, not only their session.** Connecting Google or GitHub is a form on
   Account, not a link: an account with a password types it, counted as a wrong sign-in is; one with none needs
   a sign-in in the last 10 minutes. Setting a first password needs that recent sign-in too, is refused before
   any hashing when there is a password, and is slowed per client. Making an assistant's key asks the same, since
   a key keeps working after the session ends. The old `?connect=1` link only goes to Account. Amends ADR-0045
   rule 6. (Moderate: a stolen session could add a lasting way in.)
2. **A recovery code disconnects Google and GitHub**, in the same write as the new password. (Moderate: a
   provider account an intruder connected outlived the recovery.)
3. **An access reset disconnects Google and GitHub, and stops the public links** of the member's own documents,
   each stop with its entry. Amends [[ADR-0041 Access Reset Links]]. (Moderate: a reset reaches the member's own
   documents, which are not the team's.)
4. **A verified sign-in wins.** An account records when a provider first showed its email to be its own: at a
   first sign-in through one, or when one with the same email is connected; migration 0023 fills it from the
   links already made. A provider sign-in for an address held by an account never shown so goes to a page that
   asks whether the account is the person's: if it is, they sign in with its password and connect the provider;
   if not, they take it over. The takeover keeps the account, its documents and its teams, and in one write
   clears its password, signs out every browser, replaces its recovery codes, replaces its provider links with
   this one, withdraws its assistants' keys and open reset links (each reset link with its entry), and marks the
   email shown; its public links are stopped after. An account already shown is refused as before. The claim
   waits in its own sealed cookie for 10 minutes and works once. Amends ADR-0045 rule 5. (Moderate: an address
   could be held from its owner for good.)
5. **Granting site admin says who the account is**: when it was made, how it signs in, and a warning when no
   provider ever showed its email to be its own.
6. **Leaving a team withdraws the person's assistants' keys**, in the same write as the membership. (Low: a key
   stopped working on leaving, and worked again in the next team they joined.)
7. **Archiving a solo document stops its public link**, with its entry; bringing it back does not reopen it.
   (Low: a link hidden while archived came back with the document.)
8. **The AI clients take nothing from the environment**: Anthropic's own address, the team's key alone, warnings
   only in the log and no OpenTelemetry spans; OpenAI's log too. (Low: a stray server setting could redirect
   calls or log documents.)
9. **Every link Kairan hands out** (invites, reset links, approvals, public links, the links inside downloads) is
   built on the site's published address, never on the request's. (Low.)
10. **An approval is of what the admin read**: a request asked again with other words since is refused, since its
    team is named from it. (Low.)
11. **An OpenAI answer that does not say what it used is counted at the most it could cost**, so a team's monthly
    limit is never passed on a missing number. (Low.)
12. **The record holds against the app itself**: [[ADR-0050 The App Runs As A Role That Owns Nothing]]. (Moderate:
    the trigger that keeps the record append-only could be turned off by the login the app used.)

Accepted, with the reason:

- A team owner who makes a reset link can still use it themselves, as ADR-0041 says. Emailing it to the member
  waits for the published site's email service; rule 3 limits what it reaches meanwhile.
- `ANTHROPIC_CUSTOM_HEADERS` and `OPENAI_CUSTOM_HEADERS` are still read by the SDKs: they can only add a header,
  not change where a call goes, and only whoever runs Kairan sets them.
- `TEAM_KEY_SECRET` seals three things and has no rotation yet: planned in Phase 6.
- An address is not checked by email at sign-up: rule 4 covers it until the email service is live.
- Netlify keeps every old deploy at its own address: to settle before the site goes live.
- A moderate advisory in `esbuild`, reached only through `drizzle-kit`, a tool used on a computer and never
  shipped.

What large teams asked for beyond fixes (a record of sign-ins and security events and a way to read and export
it; two-step sign-in, single sign-on and provisioning; ownership transfer, a second admin and team deletion;
erasure, backups, a security policy and terms) is planned as Phase 6, after release.

## Consequences

- A stolen session alone can no longer add a lasting way into an account, and taking an account back, by a code,
  a reset or a claim, leaves nothing of the earlier holder's ways in.
- Someone who signs up with another person's address can lose the account to that person, and with it what they
  made there. A person whose own account was never shown can keep it by signing in with its password and
  connecting Google or GitHub, which marks it shown.
- After a recovery code, a person connects Google or GitHub again on Account.
- Revisit rule 4 when sign-up checks the address by email: then every account is shown at sign-up, and the claim
  page is for accounts from before.

## Related

- Amends: [[ADR-0045 Sign-In With Google And GitHub]] (rules 5 and 6) · [[ADR-0041 Access Reset Links]]
- With: [[ADR-0050 The App Runs As A Role That Owns Nothing]]
- Builds on: [[ADR-0042 The Phase 5 Security Review]] · [[ADR-0044 Invite-Only Teams And Solo Accounts]]
- Epics: [[Sign-In With Google And GitHub]] · [[Safe To Rely On]]
