---
title: Second Opinion Before A Flag
created: 2026-12-17
updated: 2026-12-17
tags: [idea, trust]
status: exploring
theme: Trusting The Mediator
horizon: next
impact: 3
effort: 3
confidence: 3
epic:
---

# Second Opinion Before A Flag

The owner's idea, 2026-12-17: use JEV with other models so disagreements are handled fast, even with
1,000 members at once. What JEV means here is still open.

## Pitch

A flag is shown only when a second, independent model agrees that it is a contradiction. When the two
disagree, it is shown as "possible", or not at all.

## Why it might work

- Two different models rarely make the same mistake, so more of the flags shown are real.
- The second call runs only on flags, a small share of all checks.

## Why it might not

- It doubles the cost of every flag and needs a second provider's adapter
  ([[ADR-0022 A Team AI Key From Six Companies]]).
- A weaker second model lowers how many real contradictions get through.
- The models still only advise: the people involved settle a clash
  ([[ADR-0008 The Mediator Runs After Submit And Only Advises]]). Settling fast is about people answering
  quickly, not the AI deciding.

> [!warning] Riskiest assumption
> The two models' mistakes are independent of each other.

## What would raise confidence

- [ ] Score two models on the same set and count the flags where only one is right.
- [ ] The owner says what JEV is in this setting.

## Related

- Theme: [[Trusting The Mediator]]
- Tension with: [[Escalate Doubtful Checks To A Stronger Model]] (cost)
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
