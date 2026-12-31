---
title: Free Number And Day Check
created: 2026-12-17
updated: 2026-12-19
tags: [idea, cost]
status: committed
theme: Paying For Checks
horizon: now
impact: 3
effort: 2
confidence: 3
epic: Clash Check On Submit
---

# Free Number And Day Check

## Pitch

Before any AI, a plain program finds the same thing stated with different numbers, days, times or people
across a document ("day 1" in one step, "day 3" in another) and offers it as a possible clash, free and
at once.

## Why it might work

- It costs nothing and works with the AI switched off, a Phase 2 exit criterion.
- The spec's own demo is exactly this kind of clash: day 1 against day 3.

## Why it might not

- Many numbers rightly differ between steps.
- It misses clashes of meaning ("before they start" against "day 1").

> [!warning] Riskiest assumption
> Numbers that rightly differ do not drown the real ones in false alarms.

## What would raise confidence

- [ ] Run it over the dev labelled set and count hits and false alarms. It costs nothing to try.

## Related

- Theme: [[Paying For Checks]]
- Builds on: [[Contradiction Detection]]
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
- Built as the practice checker in [[Clash Check On Submit]]: [[ADR-0031 How The Clash Checker Is Picked]]
