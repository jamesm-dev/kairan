---
title: Security Event Log
created: 2026-12-24
updated: 2026-12-24
tags: [idea, security, later]
status: committed
theme: Growing Past V1
horizon: next
impact: 5
effort: 3
confidence: 4
epic: Audit Log And Security Events
---

# Security Event Log

## Pitch

Every sign-in, failed try and change to who can get in (a password, a recovery code, Google or GitHub, an
assistant key, a reset link, a role, a takeover, a site admin) is written down as a security event a team
owner can read and export, the way the record already holds every change to a document.

## Why it might work

- It is the first thing a company's security review asks for: who signed in, from where, and who changed
  access. Today Kairan can answer that only for documents.
- The record ([[Append-Only Event Log]]) already shows how: append-only, written in the same step as the
  change, and since [[ADR-0050 The App Runs As A Role That Owns Nothing]] the app itself cannot rewrite it.

## Why it might not

- Security events grow far faster than document changes, and a company wants them kept for a set time and
  then gone, which an append-only table does not do by itself.
- A client address is personal data: keeping it means saying so, and keeping it no longer than needed.

> [!warning] Riskiest assumption
> A year of events, read and exported per team, stays fast enough on the free database plan.

## What would raise confidence

- [ ] Count a demo team's security events for a month and size a year from it.

## Related

- Theme: [[Growing Past V1]]
- Extends: [[Append-Only Event Log]]
- With: [[Compliance Exports And Erasure]]
- Epic: [[Audit Log And Security Events]]
- Session: [[2026-12-24 Brainstorm - Enterprise Readiness]]
