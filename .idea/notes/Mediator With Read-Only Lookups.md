---
title: Mediator With Read-Only Lookups
created: 2026-12-17
updated: 2026-12-17
tags: [idea, clashes]
status: seed
theme: Catching Clashes
horizon: later
impact: 4
effort: 5
confidence: 2
epic:
---

# Mediator With Read-Only Lookups

  #stretch

## Pitch

Instead of one call with everything packed in, the mediator becomes an agent with read-only tools (search
the team's documents, read a step's history and its reasons) and looks up only what it needs.

## Why it might work

- It scales to large libraries.
- It makes [[Clash Check Across Documents]] and [[Ask The Record Why]] possible.

## Why it might not

- Slower, costlier and less predictable than one call, and harder to score.
- Every tool must apply the read permissions of the people involved.
- A document can carry instructions that steer an agent's lookups. Read-only limits the harm to wrong
  findings, which people can mark "not a clash".

> [!warning] Riskiest assumption
> The extra cost buys accuracy that the single call lacks.

## What would raise confidence

- [ ] Only after the single call is scored: try it on the cases the single call misses.

## Related

- Theme: [[Catching Clashes]]
- Builds on: [[ADR-0008 The Mediator Runs After Submit And Only Advises]]
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
