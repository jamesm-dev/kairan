---
title: Compliance Exports And Erasure
created: 2026-12-15
updated: 2026-12-24
tags: [idea, later]
status: committed
theme: Growing Past V1
horizon: next
impact: 3
effort: 3
confidence: 4
epic: Audit Log And Security Events
---

# Compliance Exports And Erasure

## Pitch

Export the full record, and replace a leaver's name with a label such as "Former member #12" while their entries stay.

> [!note] Brought into Phase 6 on 2026-12-24
> The owner chose to plan what large teams need as a phase after the release
> ([[ADR-0049 The Pre-Release Security Review]]). The export becomes the team owner's export of the record and
> its security events ([[Security Event Log]]); the erasure stays as written here. Both are in
> [[Audit Log And Security Events]].

## Why it might work

- The spec promises it, and the log is designed for it from the start.

## Why it might not

- Free text inside reasons can still name a person.

> [!warning] Riskiest assumption
> Replacing the name is enough for most requests.

## What would raise confidence

- [ ] Check with someone who handles privacy requests.

## Related

- Theme: [[Growing Past V1]]
- See also: [[Append-Only Event Log]] · [[Security Event Log]]
- Epic: [[Audit Log And Security Events]]
- Session: [[2026-12-15 Brainstorm - Kairan From The Spec]] · [[2026-12-24 Brainstorm - Enterprise Readiness]]
