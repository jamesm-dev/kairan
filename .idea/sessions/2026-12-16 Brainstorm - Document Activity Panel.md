---
title: 2026-12-16 Brainstorm - Document Activity Panel
created: 2026-12-16
updated: 2026-12-16
tags: [session, brainstorm, agreeing]
status: done
---

# 2026-12-16 Brainstorm - Document Activity Panel

A capture only, called from `/epic`: one idea, the owner's own, with no divergence round. Its choices
were made by the owner the same day and are recorded in
[[ADR-0018 Activity Panel Approval Gate And Owner Edits]].

## Intent ledger

- **The real goal:** people trust the official text because they can see, word by word, what each
  change did, what waits and what clashes, and who did it.
- **Success in 6 months:** a trial team reads a change in the panel and agrees or objects without
  asking anyone what it means; nobody asks "who changed this?".
- **The constraint that binds:** Phase 1 is in progress, and the mediator waits for its model choice,
  so clashes for now are found without AI.
- **What this is probably not:** real-time co-editing ([[Real-Time Co-Editing]]) or AI contradiction
  finding ([[Contradiction Detection]]).

## Ideas

- [[Activity Panel Beside The Document]] (the owner's) — impact 5, effort 4, confidence 4, now.
  Effort 4: a word diff, three sections, owner edits and a gate. Confidence 4: the record already
  holds every before and after.

## Decisions

- The panel, the diffs, the gate, owner edits and same-step clashes:
  [[ADR-0018 Activity Panel Approval Gate And Owner Edits]].

## Next steps

- [x] Turn it into the epic [[Document Activity Panel]], Phase 1.
- [ ] Build it, starting with the panel and History.

Up: [[INDEX]] · Theme: [[Agreeing On Changes]]
