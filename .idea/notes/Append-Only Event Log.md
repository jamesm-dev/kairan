---
title: Append-Only Event Log
created: 2026-12-15
updated: 2026-12-15
tags: [idea, knowing-why]
status: committed
theme: Knowing Why
horizon: now
impact: 5
effort: 3
confidence: 5
epic: Decision Record Beside The Document
---

# Append-Only Event Log

## Pitch

Every submission, batch, answer, silent yes, clash, message, override and access change is one entry that can never be edited or deleted, even by owners and admins.

## Why it might work

- A record that can be edited proves nothing.
- One log feeds the record, the digests and the agents.

## Why it might not

- Mistakes and personal data stay in it too, so corrections and erasure need their own path.

> [!warning] Riskiest assumption
> An append-only log and erasure requests can live together, by replacing names with labels.

## What would raise confidence

- [ ] Design the actor label so a name can be replaced without touching an entry.

## Related

- Theme: [[Knowing Why]]
- Epic: [[Decision Record Beside The Document]]
- See also: [[Per-Line Decision Record]]
- Session: [[2026-12-15 Brainstorm - Kairan From The Spec]]
