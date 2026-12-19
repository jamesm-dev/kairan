---
title: Gated Documents And Overrides
created: 2026-12-15
updated: 2026-12-19
tags: [epic, agreeing]
status: planned
theme: Agreeing On Changes
phase: 4
sources: [Owner Gating And Overrides, Roles Per Document]
---

# Gated Documents And Overrides

## Outcome

A document can have an owner whose approval is the last step, and any override is public.

## Acceptance criteria

- [ ] A creator sets an owner and turns gating on or off, and both are recorded (2 pts) ^tsk-67a80c
- [ ] On a gated document settled changes wait for the owner, who approves or rejects with a reason (3 pts) ^tsk-828fa5
- [ ] An owner or an Admin can override a majority objection with a reason, and everyone involved is told (3 pts) ^tsk-11ab03
- [ ] An owner can settle an unresolved clash on their document with a reason (2 pts) ^tsk-23cd4c

## Approach

Gating is one more state between a closed round and the official text.

## Dependencies

- Blocked by: [[Approval Rounds]]
- Blocked by: [[Settling A Clash]]

> [!warning] Risks
> - An absent owner stalls changes: waiting items show their age to everyone.

## Related

- Theme: [[Agreeing On Changes]]
- From: [[Owner Gating And Overrides]] · [[Roles Per Document]]
- Decisions: [[ADR-0037 Document Owners Sign-Off And Overrides]]
- Phase: 4, in [[ROADMAP]]
