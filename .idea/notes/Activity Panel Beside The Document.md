---
title: Activity Panel Beside The Document
created: 2026-12-16
updated: 2026-12-16
tags: [idea, agreeing]
status: committed
theme: Agreeing On Changes
horizon: now
impact: 5
effort: 4
confidence: 4
epic: Document Activity Panel
---

# Activity Panel Beside The Document

## Pitch

Beside every document, a panel that folds away shows what is waiting, what clashes and what changed. Each change is shown the way a code review shows one: old lines red, new lines green, the changed words highlighted. The team owner can also fix the text in place, without losing anyone's waiting change. The owner asked for it on 2026-12-16.

## Why it might work

- People see exactly what a change does before they agree to it, word by word, without opening anything.
- The record is already there: every event keeps the step's text before and after, so even past changes show this way ([[Append-Only Event Log]]).
- One place for Pending, Conflicts and History means one habit: open the document, look right.

## Why it might not

- A long document with many changes can make the panel noisy on a phone.
- Owner edits skip the round; used often, they could make agreeing feel optional.

> [!warning] Riskiest assumption
> A word-level diff of Markdown steps reads clearly to people who are not developers.

## What would raise confidence

- [ ] Show a seeded document with five people's changes to the owner and to the first trial team.
- [ ] Count how often owners edit directly once gates are on.

## Related

- Theme: [[Agreeing On Changes]]
- Epic: [[Document Activity Panel]]
- Decision: [[ADR-0018 Activity Panel Approval Gate And Owner Edits]]
- See also: [[Batched Approval With Deadlines]], [[Clashes Stay Visible]], [[Per-Line Decision Record]], [[Append-Only Event Log]]
- Session: [[2026-12-16 Brainstorm - Document Activity Panel]]
