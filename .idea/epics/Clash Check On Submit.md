---
title: Clash Check On Submit
created: 2026-12-15
updated: 2026-12-19
tags: [epic, clashes]
status: in-progress
theme: Catching Clashes
phase: 2
sources: [Contradiction Detection]
---

# Clash Check On Submit

## Outcome

Every submission is compared with the official text and the other open submissions, and each finding shows the words that led to it.

## Acceptance criteria

- [ ] A submission returns at once, and its check runs in the background and finishes within 30 seconds for a 50-step SOP (5 pts) ^tsk-f61fd0
- [x] Each change is labelled addition, wording or contradiction, with the exact words quoted from each side — verified by findings.test.ts (each change labelled addition, wording or contradiction, with both quotes), demo.test.ts and clash-check.e2e.ts (the labels and quotes on the page), 4f49039, b02b47a and b147d35, 2026-12-19 (3 pts) ^tsk-813902
- [x] A finding whose quotes are not really in the text is thrown away and the check is retried — verified by worker.test.ts (a finding whose quote is not in the text is thrown away, kept for the record, and the check tried again) and claude.test.ts, 4f60b64 and 4f49039, 2026-12-19 (2 pts) ^tsk-357611
- [x] When the AI is unavailable the change says "not checked for clashes yet", the check is retried, and nothing is hidden or blocked — verified by worker.test.ts and worker.races.test.ts (tried again with a pause, never lost, given up in the open), findings.test.ts ("not checked for clashes yet") and ai-off.e2e.ts (nothing hidden or blocked with the checker off), 4f49039, b02b47a and b147d35, 2026-12-19 (3 pts) ^tsk-fd6e81
- [x] Anyone involved can mark a finding "not a clash" with a reason, and it is recorded — verified by found.test.ts (from either side, the team owner or the creator, only with a reason, kept in the record) and clash-check.e2e.ts (the reason asked for, then shown to everyone), b02b47a and b147d35, 2026-12-19 (2 pts) ^tsk-a7386c
- [ ] Text inside a document cannot change what the mediator does, proven by hostile cases in the labelled set (3 pts) ^tsk-5b45b9

## Approach

One call to the model chosen in [[Clash Judgement Spike]], structured output, run from a Netlify background function. Drafts are never sent. See [[ADR-0008 The Mediator Runs After Submit And Only Advises]].

Submitting leaves a "check needed" entry in the database, and the worker takes entries at a pace each key's limit allows, so a burst waits instead of failing. See [[ADR-0023 Where The Mediator Runs And How It Is Reached]].

## Dependencies

- Blocked by: [[Clash Judgement Spike]]
- Blocked by: [[Approval Rounds]]

> [!warning] Risks
> - Cost growth: each check records its token count, and the owner sees a monthly total.

## Related

- Theme: [[Catching Clashes]]
- From: [[Contradiction Detection]] · [[Free Number And Day Check]]
- Decisions: [[ADR-0031 How The Clash Checker Is Picked]] · [[ADR-0032 Settling Clashes The Checker Finds]]
- Phase: 2, in [[ROADMAP]]
