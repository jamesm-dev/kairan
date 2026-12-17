---
title: One Check Per Round
created: 2026-12-17
updated: 2026-12-17
tags: [idea, cost]
status: promising
theme: Paying For Checks
horizon: now
impact: 4
effort: 2
confidence: 3
epic:
---

# One Check Per Round

## Pitch

Instead of one AI call per submitted change, the mediator checks a document once, when its round goes
out, with all its waiting changes together, through Anthropic's batch service at half price.

## Why it might work

- Rounds already go out at most once per interval, daily by default
  ([[ADR-0019 How Rounds Go Out And Close]]), so nobody waits longer than they do now.
- One call sees every waiting change at once, so a clash between two people's changes is one finding.
- Fewer calls, the batch discount (50%), and the official text repeats, so it can be cached.

## Why it might not

- A document whose rounds go out at once (0 hours), and an owner's edit, which is official at once
  ([[ADR-0018 Activity Panel Approval Gate And Owner Edits]]), still need a check of their own.
- One long call with many changes may be less accurate than short ones. It has to be scored.
- Batch results are not instant.

> [!warning] Riskiest assumption
> Accuracy holds when several changes are judged in one call.

## What would raise confidence

- [ ] Add cases with several waiting changes to the labelled set, and score them both ways.

## Related

- Theme: [[Paying For Checks]]
- Tension with: [[Clash Check On Submit]] (TSK-F61FD0: each check within 30 seconds of submit)
- Not adopted for now: [[ADR-0023 Where The Mediator Runs And How It Is Reached]], which says when to revisit
- Session: [[2026-12-17 Brainstorm - The Mediator Agent]]
