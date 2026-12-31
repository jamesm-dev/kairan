---
title: Clash Judgement Spike
created: 2026-12-15
updated: 2026-12-15
tags: [epic, clashes]
status: in-progress
theme: Catching Clashes
phase: 0
sources: [Contradiction Detection]
---

# Clash Judgement Spike

## Outcome

A written decision, backed by scores, on whether a Claude model can sort SOP changes into additions, wording and contradictions well enough to build Kairan on, and which model to use.

## Acceptance criteria

- [x] At least 60 labelled SOP change pairs exist, covering additions, rewordings, direct contradictions, contradictions between different steps, and near misses — verified by mediator.test.ts: 72 cases, 24 of them held back, 2026-12-15 (5 pts) ^tsk-e32939
- [ ] One command scores a model on the set: contradictions caught, false alarms, quotes that really appear in the text, time and cost per check (3 pts) ^tsk-73754a
- [ ] Claude Opus 5.5, Sonnet 5.5 and Haiku 5.5 are each scored three times and the results recorded (2 pts) ^tsk-8d87fc
- [ ] An ADR records the model chosen and the bar it met, or what changes in the product because none met it (1 pt) ^tsk-2d03f5

## Approach

Timebox: 2 days. A standalone script using the official Anthropic SDK with structured output. The labelled set is kept, because it becomes the test every later model must pass. The bar: at least 95% of contradictions caught and at least 90% of flags correct.

## Dependencies

- None. It can start first.

> [!warning] Risks
> - The set is too easy because the same author wrote cases and prompt: hold back a third of the cases until the prompt is final.
> - Fallback if no model meets the bar: every same-step change is shown to its authors as a possible clash, with the AI only explaining it.

## Related

- Theme: [[Catching Clashes]]
- From: [[Contradiction Detection]]
- Phase: 0, in [[ROADMAP]]
