---
title: Escalate Doubtful Checks To A Stronger Model
created: 2026-12-17
updated: 2026-12-17
tags: [idea, cost]
status: exploring
theme: Paying For Checks
horizon: next
impact: 3
effort: 3
confidence: 3
epic:
---

# Escalate Doubtful Checks To A Stronger Model

  #horizon-bet

## Pitch

A cheap model (Claude Haiku 5.5, $0.10 in and $0.50 out per million tokens) checks every change; only
what it flags or is unsure about goes to the strong model.

## Why it might work

- Most changes are additions or rewording, which are easy calls.
- Small models get better every year: a bet that within 12 to 24 months the cheap tier does most of the
  work at a fraction of the cost.

## Why it might not

- Anthropic's own guidance is to measure the strong model at a lower effort first, which often matches a
  cascade with less machinery. Two models also lose cache reuse.
- "Unsure" has to be measured on the labelled set, not taken from the model's own say-so.

> [!warning] Riskiest assumption
> The cheap model knows when it is unsure.

## What would raise confidence

- [ ] In [[Clash Judgement Spike]], score Haiku 5.5 alone. If it meets the bar, this idea is not needed.

## Related

- Theme: [[Paying For Checks]]
- Tension with: [[Second Opinion Before A Flag]]
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
