---
title: Security Policy And Operations
created: 2026-12-24
updated: 2026-12-24
tags: [idea, security, later]
status: committed
theme: Growing Past V1
horizon: next
impact: 4
effort: 2
confidence: 4
epic: Disclosure Terms And Operations
---

# Security Policy And Operations

## Pitch

What a company's security review reads before it looks at the app: how to report a vulnerability, terms
and a data processing agreement to sign, backups that are known to restore, secrets that can be replaced,
and a short page answering the usual questions.

## Why it might work

- Each is small, and a missing one stops a review on its own, however good the app is.
- Kairan already has a full copy and its restore ([[ADR-0039 A Full Copy Of A Team And Its Restore]]);
  testing it on a schedule turns a feature into a promise.

## Why it might not

- Terms and a data processing agreement are legal documents. Only whoever runs Kairan can write or
  approve them, and they may want a lawyer.
- A secret that seals stored keys cannot be replaced without reading every old seal first; done wrong,
  every team's key is lost at once.

> [!warning] Riskiest assumption
> The owner can have the terms and agreement written before the first company asks for them.

## What would raise confidence

- [ ] Read the vulnerability-reporting pages of two tools the first companies already use.

## Related

- Theme: [[Growing Past V1]]
- From: [[ADR-0049 The Pre-Release Security Review]] (what it accepted for now)
- Epic: [[Disclosure Terms And Operations]]
- Session: [[2026-12-24 Brainstorm - Enterprise Readiness]]
