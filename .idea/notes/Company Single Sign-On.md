---
title: Company Single Sign-On
created: 2026-12-24
updated: 2026-12-24
tags: [idea, security, later]
status: committed
theme: Growing Past V1
horizon: later
impact: 5
effort: 5
confidence: 3
epic: Single Sign-On And Provisioning
---

# Company Single Sign-On

## Pitch

A company signs its people in through its own identity provider (Okta, Microsoft Entra ID, Google
Workspace), and adds and removes them from there: when IT removes a leaver, Kairan stops them at once.

## Why it might work

- Large companies buy only tools their identity provider controls. Without it, Kairan stays with small
  teams however good the mediator is.
- Removing a member already ends their access and, since [[ADR-0049 The Pre-Release Security Review]],
  withdraws their assistant keys: provisioning only has to call the same step.

## Why it might not

- SAML is old, easy to get wrong and a common source of security holes; doing it by hand is risky, and a
  library is a large new dependency.
- Each identity provider has its own quirks, and none of them can be tried without an account of its own.

> [!warning] Riskiest assumption
> One protocol, chosen by a spike, covers the identity providers of the first companies that ask.

## What would raise confidence

- [ ] A spike signs in through one identity provider's free developer account, on a laptop.

## Related

- Theme: [[Growing Past V1]]
- Extends: [[Google And GitHub Sign-In]]
- Epic: [[Single Sign-On And Provisioning]]
- Session: [[2026-12-24 Brainstorm - Enterprise Readiness]]
