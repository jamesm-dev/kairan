---
title: Clash Check Across Documents
created: 2026-12-17
updated: 2026-12-17
tags: [idea, clashes]
status: exploring
theme: Catching Clashes
horizon: next
impact: 5
effort: 4
confidence: 2
epic:
---

# Clash Check Across Documents

## Pitch

A change is checked against the team's other official documents too, so the onboarding SOP and the IT SOP
stop disagreeing about the day the laptop arrives.

## Why it might work

- Many real contradictions sit between documents that different people own.
- Nobody reads every document; this is exactly what a person cannot do.

## Why it might not

- [[ADR-0008 The Mediator Runs After Submit And Only Advises]] says the mediator receives nothing from
  another document. This needs a new decision.
- A finding can leak words from a document the author may not read. Only documents everyone involved can
  read may be used.
- Cost grows with the library, and choosing the few documents worth comparing needs a search step.

> [!warning] Riskiest assumption
> There is a cheap, reliable way to pick the few documents that matter for a change.

## What would raise confidence

- [ ] Count, in real or demo SOPs, how many contradictions are between documents rather than inside one.

## Related

- Theme: [[Catching Clashes]]
- Builds on: [[Contradiction Detection]]
- Needs: [[Mediator With Read-Only Lookups]] or a search step
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
