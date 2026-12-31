---
title: Contradiction Detection
created: 2026-12-15
updated: 2026-12-15
tags: [idea, clashes]
status: committed
theme: Catching Clashes
horizon: now
impact: 5
effort: 4
confidence: 2
epic: Clash Judgement Spike
---

# Contradiction Detection

## Pitch

When a change is submitted, the mediator sorts it into an addition, a wording difference or a real contradiction, and shows exactly which words clash.

## Why it might work

- Additions and wording need no meeting; only real clashes should cost attention.
- This is the wedge: no tool found in the spec does it.

## Why it might not

- A wrong flag wastes time; a missed one lets an error through.

> [!warning] Riskiest assumption
> A model can tell a contradiction from a rewording reliably enough to be trusted. The spec names this the biggest risk.

## What would raise confidence

- [ ] Score models against labelled SOP pairs before building on them.
- [ ] Let people mark "not a clash" and measure how often they do.

## Related

- Theme: [[Catching Clashes]]
- Epic: [[Clash Judgement Spike]]
- See also: [[Relayed Negotiation]], [[Clashes Stay Visible]]
- Session: [[2026-12-15 Brainstorm - Kairan From The Spec]]
