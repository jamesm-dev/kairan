---
title: Remembers What Was Dismissed
created: 2026-12-17
updated: 2026-12-17
tags: [idea, trust]
status: exploring
theme: Trusting The Mediator
horizon: now
impact: 4
effort: 2
confidence: 4
epic:
---

# Remembers What Was Dismissed

## Pitch

When someone marks a finding "not a clash" with a reason, the next check of the same steps is given that
dismissal, so the mediator does not raise the same pair again unless their words changed.

## Why it might work

- The same false alarm, raised twice, is what teaches people to stop reading flags.
- "Not a clash" with a reason is already planned and recorded ([[Clash Check On Submit]], TSK-A7386C), so
  this is a few lines added to the check's input.

## Why it might not

- One person's dismissal could hide a real clash later.
- The reason is text people wrote, so it is one more place an instruction to the model could hide.

> [!warning] Riskiest assumption
> Most dismissals are right.

## What would raise confidence

- [ ] In the trial, count flags raised again on a pair already dismissed.

## Related

- Theme: [[Trusting The Mediator]]
- Works with: [[Ask Before Labelling]], [[Real Cases Grow The Test Set]]
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
