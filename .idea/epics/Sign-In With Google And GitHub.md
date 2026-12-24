---
title: Sign-In With Google And GitHub
created: 2026-12-21
updated: 2026-12-24
tags: [epic, access]
status: done
theme: People And Agents
phase: 5
sources: [Google And GitHub Sign-In]
---

# Sign-In With Google And GitHub

## Outcome

A person signs in with their Google or GitHub account instead of a password, under the same rules about
who joins or starts a team, and the sign-in page offers nothing that does not work.

## Acceptance criteria

- [x] "Continue with Google" and "Continue with GitHub" sign a person in, checking state and PKCE, trusting only a verified email and the provider's stable id; each button shows only when its provider is set up, and "Coming soon" is gone — verified by sign-in/state.test.ts, sign-in/sign-in.test.ts, sign-in-providers.e2e.ts and accounts.e2e.ts, 3af5b58, 0f2ba2d, c10b288 and 49993a8 (5 pts) ^tsk-35b451
- [x] A first sign-in with a provider follows the sign-up rules: an invite link joins that team, an approved request's link starts their team, anything else makes a solo account — verified by sign-in/sign-in.test.ts and sign-in-providers.e2e.ts, 3af5b58 (3 pts) ^tsk-1d4eb6
- [x] An address that already has an account is never joined to a provider by itself: the person signs in as they always did and connects Google or GitHub on Account, where they can also disconnect it, never leaving the account with no way in — verified by sign-in/sign-in.test.ts and sign-in-providers.e2e.ts, 3af5b58; amended by [[ADR-0049 The Pre-Release Security Review]] and verified again by sign-in/security-review.test.ts (connecting asks for the password or a recent sign-in; an account no provider vouched for is taken over only after "Is this account yours?", and one a provider vouched for is refused), sign-in.test.ts and sign-in-providers.e2e.ts, 98493df, 2026-12-24 (3 pts) ^tsk-5c104c
- [x] On a laptop and in tests, a local stand-in plays Google and GitHub, so the whole flow runs with neither; the four provider settings are in `.env.example` with empty values — verified by sign-in/providers.test.ts, sign-in/sign-in.test.ts, sign-in-providers.e2e.ts and netlify.smoke.ts, 3af5b58 and c10b288 (2 pts) ^tsk-009456

## Approach

The authorization code flow by hand with `fetch` and `node:crypto` (state and PKCE with S256),
against endpoints read from the providers' own documents; a provider's account is keyed on its stable id
(Google's `sub`, GitHub's numeric `id`), never on the email. See
[[ADR-0045 Sign-In With Google And GitHub]].

> [!note] Amended on 2026-12-24 by the pre-release security review
> Connecting a provider on Account now asks for the password, or a sign-in in the last 10 minutes.
> An account no provider has shown to be its own can be taken over through a provider that has: the
> person is asked "Is this account yours?" and must confirm, and the takeover ends the password, every
> session, connection and key. An account a provider has vouched for is still never joined by itself.
> See [[ADR-0049 The Pre-Release Security Review]].

## Dependencies

- Blocked by: [[Access Requests And Solo Accounts]] (which rules a first sign-in follows)

> [!warning] Risks
> - Whoever runs Kairan must set up a Google app and a GitHub app for the published address. Early sign:
>   the release checklist reaches sign-in with neither set, and the buttons stay hidden.
> - New GitHub OAuth apps get expiring tokens from 2027-01-05; Kairan uses the token once, at sign-in.

## Related

- Theme: [[People And Agents]]
- From: [[Google And GitHub Sign-In]]
- Decisions: [[ADR-0045 Sign-In With Google And GitHub]] · [[ADR-0049 The Pre-Release Security Review]]
- Phase: 5, in [[ROADMAP]]
