---
title: Wording And Combined Versions
created: 2026-12-15
updated: 2026-12-19
tags: [epic, clashes]
status: in-progress
theme: Catching Clashes
phase: 2
sources: [Final Wording Pass]
---

# Wording And Combined Versions

## Outcome

The mediator offers a combined version or a tidier wording that people can accept or edit, and that keeps the meaning they agreed on.

## Acceptance criteria

- [x] A wording finding comes with one suggested text, which its author can accept, edit or ignore — verified by findings.test.ts (one suggestion per wording finding; take, edit or ignore, by its author only) and clash-check.e2e.ts (taking it revises the change; editing it opens a draft), b02b47a and b147d35, 2026-12-19 (3 pts) ^tsk-dd3d4e
- [x] A clash can ask for a combined version, offered to all sides as a proposal like any other — verified by found.test.ts (asked once, by a side or the tie-breaker) and worker.test.ts (the combined version offered to every side as a proposal), 4f49039 and b02b47a, 2026-12-19 (3 pts) ^tsk-ebf8fd
- [x] A finished round offers one wording pass over the document as a draft change, never applied by itself — verified by worker.test.ts and findings.test.ts (one pass per finished round, offered as a draft, never applied by itself) and clash-settle.e2e.ts (taken as a draft; the official text unchanged), b02b47a and b147d35, 2026-12-19 (3 pts) ^tsk-e37f0a
- [ ] Suggested wording keeps the meaning in at least 95% of the labelled wording cases (2 pts) ^tsk-735e13

## Approach

Suggestions enter through the same submit path as a person's change, so there is no way for the mediator to write to the official text.

## Dependencies

- Blocked by: [[Settling A Clash]]

> [!warning] Risks
> - Suggestions nobody uses: measure accepted against offered and drop the pass if it is ignored.

## Related

- Theme: [[Catching Clashes]]
- From: [[Final Wording Pass]]
- Decisions: [[ADR-0031 How The Clash Checker Is Picked]] · [[ADR-0032 Settling Clashes The Checker Finds]]
- Phase: 2, in [[ROADMAP]]
