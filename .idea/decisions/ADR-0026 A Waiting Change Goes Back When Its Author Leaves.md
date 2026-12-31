---
title: ADR-0026 A Waiting Change Goes Back When Its Author Leaves
created: 2026-12-18
updated: 2026-12-18
tags: [adr, decision, agreeing]
status: accepted
decision: When the team owner removes someone, or they delete their account, every change of theirs still waiting in that team goes back to them at once and never becomes official without them
supersedes:
superseded_by:
---

# ADR-0026 A Waiting Change Goes Back When Its Author Leaves

## Context

A change waits while its round runs, and becomes official at its deadline unless more than half of those
asked object ([[ADR-0019 How Rounds Go Out And Close]]). Nothing looked at whether its author was still
in the team. [[ADR-0021 Password Changes Account Deletion And The Team Key]] rule 2 left the changes of
someone who deletes their account "to the rules for a member who was removed", and there were none: a
change could become official by silence after its author had gone, with nobody left to answer for it,
revise it when someone objects, or settle a clash over it ([[ADR-0020 Settling Same-Step Clashes]]).
[[SPECS]] makes whoever last changed a line accountable for it.

The owner, 2026-12-18: "send it back to them when they're removed".

## Options

| Option | Pros | Cons |
|---|---|---|
| Let the round decide, as before | Nothing to build; the others can still object | A change can become official with nobody behind it to answer for it, revise it, or settle a clash over it |
| Send it back to its author at once | Nothing becomes official without someone in the team behind it; nobody is asked about a change its author can no longer change | A useful change is lost unless someone else submits it again |

The owner chose to send it back.

## Decision

1. **Leaving the team sends back every change of theirs still waiting there**, at once and in the same
   recorded change as the removal or the account's deletion: whether its round went out or not, and
   whether a clash holds it. Its entry is `change.back` with `after: 'left'`, under the author's label,
   and History says "Its author left the team."
2. **Nobody is asked about it any more.** It leaves Pending and any clash it was in; answers already
   given stay with it. Another change that waited only for a clash with it goes on at the next look at
   the document or the next scheduled tick ([[ADR-0007 Deadlines Close On Schedule And On Read]]).
3. **Someone removed keeps it as a change that went back** ([[ADR-0019 How Rounds Go Out And Close]]
   rule 8): it is theirs again if they rejoin the team.
4. **A deleted account lets it go**: what it would have made is deleted with the account, as its drafts
   are, and the record keeps that it went back. So is any change of theirs that went back earlier and
   was never picked up.
5. **A change whose author is no longer in the team goes back when its round closes**, never official.
   It catches one submitted at the very moment its author was removed. If that author's account is gone,
   it is let go as in rule 4, and so is one of theirs that goes back because a clash was settled for
   another version.
6. **Documents are locked first.** Leaving first takes the row lock of every document it sends a change
   back on, in one order, before the account and the membership, as sharing and a round going out lock
   the document first. So a removal and a round closing take turns, and never both settle one change.

## Consequences

- A change nobody stands behind never becomes official by silence.
- A useful change from someone who left is lost unless someone else submits it again; History says why it
  went back.
- A new role that cannot edit, or leaving a department, sends nothing back: the person is still in the
  team and can answer for their changes. Revisit if that turns out wrong.
- No new column and no migration: `back_why` is plain text, and `left` is one more reason in it.

## Related

- Amends: [[ADR-0021 Password Changes Account Deletion And The Team Key]] (rule 2: what happens to changes still waiting) · [[ADR-0019 How Rounds Go Out And Close]] (a change also goes back when its author leaves)
- Builds on: [[ADR-0005 One Event Log With Current-State Tables]] · [[ADR-0020 Settling Same-Step Clashes]]
- Epics: [[Approval Rounds]] · [[Accounts And Document Access]]
