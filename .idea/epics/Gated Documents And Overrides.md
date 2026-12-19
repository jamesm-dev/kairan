---
title: Gated Documents And Overrides
created: 2026-12-15
updated: 2026-12-20
tags: [epic, agreeing]
status: done
theme: Agreeing On Changes
phase: 4
sources: [Owner Gating And Overrides, Roles Per Document]
---

# Gated Documents And Overrides

## Outcome

A document can have an owner whose approval is the last step, and any override is public.

## Acceptance criteria

- [x] A creator sets an owner and turns gating on or off, and both are recorded — verified by documents/owner.test.ts (the team owner, and the creator while they can read it, name an owner and switch sign-off, each one entry with before and after; nobody else), upkeep-record.test.ts (History shows before and after) and owner-signoff.e2e.ts (with a reason, without script, read by everyone), f255c7a, a887a9b and 99270b1, 2026-12-20 (2 pts) ^tsk-67a80c
- [x] On a gated document settled changes wait for the owner, who approves or rejects with a reason — verified by rounds/owner.test.ts (a round that passes, a direct edit and a settled clash each wait for the owner; a no needs a reason and sends the change back), owner-signoff.e2e.ts (every reader sees for whom it waits; the owner approves, or turns it down with a reason its author reads), upkeep.test.ts (the owner is asked) and parity-owner.test.ts with tools.test.ts (the same through `respond`), f255c7a, a887a9b, 27c354c and 99270b1, 2026-12-20 (3 pts) ^tsk-828fa5
- [x] An owner or an Admin can override a majority objection with a reason, and everyone involved is told — verified by override.test.ts (the document owner, the team owner or a holder of `doc:override`, with a reason every reader sees in History; on a document with sign-off it waits for the owner), upkeep.test.ts (the author, everyone asked in that round and the owner are told) and owner-signoff.e2e.ts (a viewer reads the reason); on the web only (ADR-0037 rule 12), e726722, a887a9b and 99270b1, 2026-12-20 (3 pts) ^tsk-11ab03
- [x] An owner can settle an unresolved clash on their document with a reason — verified by owner-clash.test.ts (the document owner settles a clash and breaks a found clash's tie with a reason everyone sees; the team owner stands in when the owner cannot read it), e726722, 2026-12-20 (2 pts) ^tsk-23cd4c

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
