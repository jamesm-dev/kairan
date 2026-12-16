---
title: Check My Draft On Request
created: 2026-12-17
updated: 2026-12-17
tags: [idea, clashes]
status: exploring
theme: Catching Clashes
horizon: next
impact: 4
effort: 3
confidence: 3
epic:
---

# Check My Draft On Request

## Pitch

An author presses "Check my draft" before submitting, and the mediator tells only them which official
steps their draft may contradict.

## Why it might work

- Most clashes get fixed before anyone else is bothered.
- The author asks for it, so nothing is sent without their action.
- The same check can be a tool their own agent calls ([[Kairan Tools For Agents]]).

## Why it might not

- [[ADR-0008 The Mediator Runs After Submit And Only Advises]] and the spec say the mediator never receives
  a draft and runs only on submit. This needs a new decision.
- Each press costs money: cap it per person.

> [!warning] Riskiest assumption
> Authors want it enough to press it.

## What would raise confidence

- [ ] The owner decides whether a private check the author asks for fits the spec's intent.

## Related

- Theme: [[Catching Clashes]]
- Builds on: [[Private Drafts And Explicit Submit]], [[Contradiction Detection]]
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
