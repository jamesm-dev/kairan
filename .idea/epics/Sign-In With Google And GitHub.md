---
title: Sign-In With Google And GitHub
created: 2026-12-21
updated: 2026-12-21
tags: [epic, access]
status: planned
theme: People And Agents
phase: 5
sources: [Google And GitHub Sign-In]
---

# Sign-In With Google And GitHub

## Outcome

A person signs in with their Google or GitHub account instead of a password, under the same rules about
who joins or starts a team, and the sign-in page offers nothing that does not work.

## Acceptance criteria

- [ ] "Continue with Google" and "Continue with GitHub" sign a person in, checking state and PKCE, trusting only a verified email and the provider's stable id; each button shows only when its provider is set up, and "Coming soon" is gone (5 pts) ^tsk-35b451
- [ ] A first sign-in with a provider follows the sign-up rules: an invite link joins that team, an approved request's link starts their team, anything else makes a solo account (3 pts) ^tsk-1d4eb6
- [ ] An address that already has an account is never joined to a provider by itself: the person signs in as they always did and connects Google or GitHub on Account, where they can also disconnect it, never leaving the account with no way in (3 pts) ^tsk-5c104c
- [ ] On a laptop and in tests, a local stand-in plays Google and GitHub, so the whole flow runs with neither; the four provider settings are in `.env.example` with empty values (2 pts) ^tsk-009456

## Approach

The authorization code flow by hand with `fetch` and `node:crypto` (state and PKCE with S256),
against endpoints read from the providers' own documents; a provider's account is keyed on its stable id
(Google's `sub`, GitHub's numeric `id`), never on the email. See
[[ADR-0045 Sign-In With Google And GitHub]].

## Dependencies

- Blocked by: [[Access Requests And Solo Accounts]] (which rules a first sign-in follows)

> [!warning] Risks
> - Whoever runs Kairan must set up a Google app and a GitHub app for the published address. Early sign:
>   the release checklist reaches sign-in with neither set, and the buttons stay hidden.
> - New GitHub OAuth apps get expiring tokens from 2027-01-05; Kairan uses the token once, at sign-in.

## Related

- Theme: [[People And Agents]]
- From: [[Google And GitHub Sign-In]]
- Decisions: [[ADR-0045 Sign-In With Google And GitHub]]
- Phase: 5, in [[ROADMAP]]
