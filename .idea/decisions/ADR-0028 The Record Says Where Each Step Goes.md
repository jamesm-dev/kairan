---
title: ADR-0028 The Record Says Where Each Step Goes
created: 2026-12-19
updated: 2026-12-19
tags: [adr, decision, record]
status: accepted
decision: An entry that adds or moves a step names the step it goes right after, so the official document can be rebuilt from the record alone, and a test holds every change to that
supersedes:
superseded_by:
---

# ADR-0028 The Record Says Where Each Step Goes

## Context

[[ADR-0005 One Event Log With Current-State Tables]] keeps the official text in `section` and every
change in `event`, and promises that the two never disagree. The [[Decision Record Beside The Document]]
epic asks for proof: replaying a document's entries must give its official text (TSK-5FC7F7).

Until now an entry said that a step was added or moved, and with what words, but not where it went. The
text of each step could be replayed; its order could not.

## Options

| Option | Pros | Cons |
|---|---|---|
| Name the step each added or moved step goes right after (`place`) | One nullable column; an entry still says one thing about one step; order survives any mix of edits, additions and moves | A change's entries must be written in an order that replays: removals and edits first, then additions and moves by their new place |
| Store each step's position number | Simple to read | Every addition or move renumbers the steps after it, so one change writes an entry for every step below it |
| Store a snapshot of the whole document with each change | Replay is trivial | The record grows by the whole document on every change, and an entry stops being about one step |

## Decision

1. **`event.place`** (migration 0013) holds, on `section.added` and `section.moved`, the id of the step
   it goes right after, or `first`. Every path that adds or moves a step writes it: a change made
   official, an owner edit, a new document, an import and the demo seeds.
2. **A change writes its entries in an order that replays**: removals and edits first, then additions
   and moves in the order of their new places. History lists a change's steps in that order.
3. **`replay()` rebuilds a document from its entries alone**, and the property test in `replay.test.ts`
   runs 100 seeded sequences of real actions (submit, owner edit, deadline, answers, a settled clash),
   checking after every action that the replay equals the official document.
4. **Older records replay where they can.** An addition written before 0013 without a place goes last,
   which is right for documents created in order. A move without a place, a place that cannot be found,
   or the one-off `document.converted` entry of migration 0005 stops the replay with an error rather
   than a wrong answer.
5. **Replay is for tests and audits.** It returns a document's whole text with no access check, so it is
   never put behind a request without one.

## Consequences

- The promise of ADR-0005 is now tested on every change, not assumed.
- Supabase needs migration 0013 before this code is published, or new entries fail to write.
- Documents converted to Markdown in migration 0005 replay only from the conversion on.
- An action with 12 or more edits and removals no longer shows its moves among the steps History lists.

## Related

- Builds on: [[ADR-0005 One Event Log With Current-State Tables]] · [[ADR-0014 Documents Are Markdown Files]]
- Epics: [[Decision Record Beside The Document]]
