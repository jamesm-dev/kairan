---
title: Google And GitHub Sign-In
created: 2026-12-21
updated: 2026-12-21
tags: [idea, access]
status: committed
theme: People And Agents
horizon: now
impact: 3
effort: 3
confidence: 4
epic: Sign-In With Google And GitHub
---

# Google And GitHub Sign-In

## Pitch

The sign-in page's two "Continue with Google / GitHub, coming soon" buttons become real: a person signs in
with their Google or GitHub account instead of a password.

The owner's words, 2026-12-21, asked what to do with the buttons: "make them work both".

## Why it might work

- One click, no password to forget, and Google and GitHub have already checked the email address, which
  Kairan's own sign-up never does.
- The rules stay the same as signing up: an invite still decides which team someone joins, and an
  approved request still decides who starts one ([[Invite-Only Teams And Access Requests]]).

## Why it might not

- It brings two outside services into sign-in, which [[ADR-0003 Password Sign-In And Invite Links]]
  chose to avoid: Google and GitHub apps for whoever runs Kairan to set up, and their outages become
  Kairan's.
- Joining a provider to an account that already exists by matching the email would let whoever made that
  account first, with someone else's address, keep a way in. Linking has to be done by the signed-in
  person.

> [!warning] Riskiest assumption
> Whoever runs Kairan sets up both providers' apps before the release, or the buttons stay hidden.

## What would raise confidence

- [ ] The whole flow runs on a laptop against a local stand-in for both providers.

## Related

- Theme: [[People And Agents]]
- Extends: [[Accounts And Invite Links]]
- Epic: [[Sign-In With Google And GitHub]]
- Session: [[2026-12-21 Brainstorm - Invite-Only Access]]
