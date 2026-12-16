---
title: Real Cases Grow The Test Set
created: 2026-12-17
updated: 2026-12-17
tags: [idea, trust]
status: exploring
theme: Trusting The Mediator
horizon: next
impact: 4
effort: 3
confidence: 4
epic:
---

# Real Cases Grow The Test Set

## Pitch

With the team's consent, every "not a clash" and every settled clash becomes a candidate labelled case, so
each new model, provider or instruction change is scored on real SOPs, not only on cases the builder wrote.

## Why it might work

- Phase 2's named risk is good scores on the labelled set and poor ones on real SOPs.
- [[ADR-0022 A Team AI Key From Six Companies]] makes each company wait for a passing score; real cases
  make those scores mean something.
- It compounds: every later model choice gets cheaper to make and to trust.

## Why it might not

- Teams may not consent, and real text needs names and details taken out.
- The held-back rule must hold for new cases too: whoever writes the mediator's instructions never reads
  the held-back ones.

> [!warning] Riskiest assumption
> Teams agree to share their clashes in some form.

## What would raise confidence

- [ ] Ask the trial team whether they would allow it, and in what form.

## Related

- Theme: [[Trusting The Mediator]]
- Builds on: [[Contradiction Detection]], [[Clash Judgement Spike]]
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
