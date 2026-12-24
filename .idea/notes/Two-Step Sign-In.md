---
title: Two-Step Sign-In
created: 2026-12-24
updated: 2026-12-24
tags: [idea, security, later]
status: committed
theme: Growing Past V1
horizon: next
impact: 4
effort: 3
confidence: 4
epic: Two-Step Sign-In Required By Teams
---

# Two-Step Sign-In

## Pitch

After the password, or after Google or GitHub, Kairan asks for a code from an authenticator app. A team
owner can require it for everyone in the team.

## Why it might work

- Most company security policies require it, and a stolen password alone then gets nobody in.
- The pieces exist: recovery codes already stand in when a person loses their way in, and wrong tries are
  already counted and slowed.

## Why it might not

- A person who loses their phone and their recovery codes is locked out, and in v1 there is no email to
  send a reset to; the team owner's reset link ([[ADR-0041 Access Reset Links]]) is the way back.
- Requiring it for a team can stop someone mid-task. They need a clear way to set it up on the spot.

> [!warning] Riskiest assumption
> Authenticator codes are enough for the companies Kairan meets first, and passkeys can wait for a spike.

## What would raise confidence

- [ ] Ask the first company that reviews Kairan which second steps its policy accepts.

## Related

- Theme: [[Growing Past V1]]
- Extends: [[Accounts And Invite Links]] · [[Google And GitHub Sign-In]]
- Epic: [[Two-Step Sign-In Required By Teams]]
- Session: [[2026-12-24 Brainstorm - Enterprise Readiness]]
