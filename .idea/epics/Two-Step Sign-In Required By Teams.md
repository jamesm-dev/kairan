---
title: Two-Step Sign-In Required By Teams
created: 2026-12-24
updated: 2026-12-24
tags: [epic, security]
status: planned
theme: Growing Past V1
phase: 6
sources: [Two-Step Sign-In]
---

# Two-Step Sign-In Required By Teams

## Outcome

A person can add a code from an authenticator app to every sign-in, and a team owner can require it, so a
stolen password or provider account alone gets nobody into the team's documents.

## Acceptance criteria

- [ ] A person turns on two-step sign-in with an authenticator app: Kairan shows a code to scan, asks for one current code to confirm, and gives new recovery codes (3 pts) ^tsk-26e39a
- [ ] With it on, every sign-in (password, Google, GitHub, a reset link, a takeover) asks for a current code before a session starts; a recovery code works in its place, and wrong codes are slowed like wrong passwords (3 pts) ^tsk-2faecb
- [ ] The secret behind the codes is sealed at rest and never shown again, a code is used once, and turning two-step sign-in off asks for a code (2 pts) ^tsk-308150
- [ ] Adding a way in (a provider, an assistant key, a password) asks for a current code too when two-step sign-in is on (2 pts) ^tsk-3ee75d
- [ ] A team owner requires two-step sign-in: a member without it is sent to set it up before reaching the team's documents, and their assistant keys stop working until they have (3 pts) ^tsk-429ed6
- [ ] A spike decides whether a passkey can stand in as the second step, or as a way in of its own, and its answer is an ADR (2 pts) ^tsk-435ef7

## Approach

Time-based one-time codes (RFC 6238) by hand with `node:crypto`, as the provider sign-in is, with the secret
sealed like a team's AI key. The check sits where a session starts, so every way in passes through it, and
`confirmItIsYou` asks for a code beside the password ([[ADR-0049 The Pre-Release Security Review]] rule 1).

## Dependencies

- Blocked by: [[Sign-In With Google And GitHub]] (every way in that must ask)
- With: [[Audit Log And Security Events]] (turning it on or off is a security event)

> [!warning] Risks
> - A person with no phone and no recovery codes is locked out until their team owner makes a reset link.
>   Early sign: a reset link signs someone in past the second step.
> - Passkeys are what companies move to next. Early sign: the first company review asks for them.

## Related

- Theme: [[Growing Past V1]]
- From: [[Two-Step Sign-In]]
- Decisions: [[ADR-0041 Access Reset Links]] · [[ADR-0049 The Pre-Release Security Review]]
- Phase: 6, in [[ROADMAP]]
