---
title: ADR-0045 Sign-In With Google And GitHub
created: 2026-12-21
updated: 2026-12-24
tags: [adr, decision]
status: accepted
decision: Password, Google or GitHub; a provider keyed on its stable id, linked only by the signed-in person
supersedes: ADR-0003 Password Sign-In And Invite Links
superseded_by:
---

# ADR-0045 Sign-In With Google And GitHub

## Context

[[ADR-0003 Password Sign-In And Invite Links]] chose email and password with invite links, and weighed
Google sign-in against it: one click and no passwords, but a Google project to set up and nothing for
people without a Google account. The sign-in page has since shown two disabled "Continue with Google" and
"Continue with GitHub" buttons marked "Coming soon", which no plan backed. A read-only audit on 2026-12-21
found them; asked whether to remove them, keep them or build one, the owner answered: "make them work
both" ([[Google And GitHub Sign-In]]).

The same day set who may join or start a team
([[ADR-0044 Invite-Only Teams And Solo Accounts]]); a sign-in with a provider must follow those rules.

## Options

| Option | Pros | Cons |
|---|---|---|
| Password only; remove the buttons (Claude's recommendation) | No outside service in sign-in | People keep yet another password |
| Google only | Most people have a Google account | Leaves GitHub's button promising nothing |
| Google and GitHub (the owner's choice) | One click for most people; the address is checked by the provider | Two apps for whoever runs Kairan to set up; their outages affect sign-in |

How to build it:

| Option | Pros | Cons |
|---|---|---|
| A sign-in library | Less code of our own | A dependency in the most sensitive path; endpoints a local stand-in cannot replace |
| By hand, with `fetch` and `node:crypto` | Three requests per provider, each visible; a stand-in can play both providers | The checks are ours to get right, and to test |

## Decision

Everything ADR-0003 set stays: email and password hashed with scrypt, database sessions, recovery codes,
invite links, and reset links ([[ADR-0041 Access Reset Links]]). Added, by the owner's choice of
2026-12-21:

1. **Google and GitHub sign-in by the authorization code flow, built by hand.** Each start makes a random
   `state` and a PKCE verifier (method `S256`), kept for 10 minutes in a cookie that is `HttpOnly`,
   `Secure` on the published site and `SameSite=Lax`; the callback refuses any `state` or verifier that
   does not match. The client secret never leaves the server.
2. **Google**, from its discovery document and OpenID Connect guide, read 2026-12-21: authorize at
   `https://accounts.google.com/o/oauth2/v2/auth` with `scope=openid email profile`, exchange the code at
   `https://oauth2.googleapis.com/token`, then read `https://openidconnect.googleapis.com/v1/userinfo`.
   The account is keyed on `sub`, as Google says to, never on the email; the email is accepted only when
   `email_verified` is true.
3. **GitHub**, from its OAuth app guide and REST reference, read 2026-12-21: authorize at
   `https://github.com/login/oauth/authorize` with `scope=user:email` and PKCE, exchange at
   `https://github.com/login/oauth/access_token` asking for JSON, then read `GET /user` for the numeric
   `id` and `GET /user/emails` for the email marked both `primary` and `verified`, with
   `X-GitHub-Api-Version: 2026-03-10`. The account is keyed on the `id`. No verified primary email, no
   sign-in.
4. **Who a first sign-in becomes.** A provider's account seen for the first time, whose verified email
   has no Kairan account, makes a new account with no password, under ADR-0044's rules: an invite link
   joins that team, an approved request's link starts their team, anything else is a solo account. Its
   recovery codes are shown once, as at sign-up.
5. **Never joined by matching the email.** If the verified email already has a Kairan account that is not
   linked to this provider account, the sign-in stops and says to sign in as usual and connect the
   provider on Account. Otherwise whoever made that account first with someone else's address would keep
   a way into the account its real owner then uses.
6. **Account** shows each provider, connected or not, with when it was connected. Connecting runs the
   same flow while signed in; a provider account already linked elsewhere is refused. Disconnecting is
   refused when it would leave no way in: no password and no other provider. An account with no password
   may set one there.
7. **Settings**: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`,
   documented empty in `.env.example`, Netlify secrets when published. A provider's button shows only when
   both of its values are set; "Coming soon" goes. Its callback is `<URL>/signin/google/callback` or
   `<URL>/signin/github/callback`, registered exactly so with the provider.
8. **On a computer and in tests**, a local stand-in plays both providers: its own sign-in page and its
   own token and user endpoints, chosen only off the published build, so the whole flow runs with neither
   provider. The published build contains no stand-in.
9. The callbacks are slowed per client, as sign-in is. Kairan keeps the provider's stable id, the verified
   email and when it was linked; it keeps no provider token, name or picture.
10. **Deleting an account deletes its provider links**, so the address they hold is gone with it, and a
    provider sign-in never reaches a deleted account. The `state` cookie names which flow started it,
    signing in or connecting, and for connecting, which account, so one flow can never finish the other.

## Consequences

- One click for most people, and the provider has checked the address, which Kairan's own sign-up never
  does. Sign-up by password still works, so nobody needs Google or GitHub.
- Whoever runs Kairan sets up a Google OAuth client and a GitHub OAuth app for the published address
  before the buttons appear there.
- A Google or GitHub outage stops that way in only. People with a password, or the other provider, still
  sign in.
- New GitHub OAuth apps get access tokens that expire after 8 hours from 2027-01-05. Kairan uses the token
  once, at sign-in, so this changes nothing.
- The privacy page says what Kairan receives from each provider and what it keeps.
- Revisit if a third provider is asked for, or if a provider changes its endpoints.

## Related

- Supersedes: [[ADR-0003 Password Sign-In And Invite Links]]
- Rules 5 and 6 amended by: [[ADR-0049 The Pre-Release Security Review]] (a verified sign-in may claim an account nobody showed to own its email, after a confirmation; connecting asks for the password or a recent sign-in)
- Epic: [[Sign-In With Google And GitHub]]
- Builds on: [[ADR-0044 Invite-Only Teams And Solo Accounts]] · [[ADR-0042 The Phase 5 Security Review]]
