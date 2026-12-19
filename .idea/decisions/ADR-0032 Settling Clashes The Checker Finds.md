---
title: ADR-0032 Settling Clashes The Checker Finds
created: 2026-12-19
updated: 2026-12-19
tags: [adr, decision, mediator, rounds]
status: accepted
decision: Every change is checked, official at once or waiting; a clash the checker finds is stored with one row per side and judged open on read, even when its change is already official; each side is told the other's words and reason under the checker's name, answers keep, accept, propose or not a clash, an official line's last editor is asked, and an open one holds a waiting change at the deadline
supersedes:
superseded_by:
---

# ADR-0032 Settling Clashes The Checker Finds

## Context

[[ADR-0020 Settling Same-Step Clashes]] settles clashes between waiting versions of one step, worked out
from what waits and never stored. The clash checker
([[ADR-0008 The Mediator Runs After Submit And Only Advises]],
[[ADR-0031 How The Clash Checker Is Picked]]) finds another kind: a waiting change against an official
line, or against a different step of another waiting change, such as "day 3" here and "day 1" there.
Nothing that waits says so, and asking again costs a call, so it cannot simply be worked out on read.
Most changes never wait at all: on a document without the approval gate a change is official at once
([[ADR-0018 Activity Panel Approval Gate And Owner Edits]] rule 3), so is the owner's own edit, and a
round can close before a check comes back. ADR-0008 says the finding then still opens the clash and
marks the line unresolved.
[[Settling A Clash]] asks for the relay, the settling, unresolved lines, the line's last editor, the
creator's tie-break and a full record; [[Clash Check On Submit]] adds "not a clash" with a reason.

## Options

| Option | Pros | Cons |
|---|---|---|
| Store each found clash with one row per side | Answers have somewhere to live; the finding stays as it was checked | A stored row can go stale, so "open" must still be judged on read |
| Ask the checker again on every read | Never stale | A paid call per page view; the answer can change between two reads |
| Show findings as notes, with nothing to settle | Simplest | [[ADR-0006 Rules The Spec Leaves Open]] rule 6: silence never settles a contradiction |

## Decision

1. **Every change is checked**: a submitted one, one official at once on a document without the gate,
   and the owner's own edit each leave one check entry (ADR-0023 rule 5).
2. **A found clash is stored** with its sides: the change side (a waiting change's step at its revision,
   or the official line the change made, and the words quoted) and the other side (an official line or
   another change's step, and its quote), with the checker's why and whether the practice checker found
   it.
3. **Open is decided on read.** It is open while the change side still stands (the change waits at the
   same revision, or it is official and its quote still stands in the line), the other quote still
   stands, and no same-step clash already covers the step. Otherwise it is over, with nobody answering.
4. **A finding about a change already official still opens a clash** (ADR-0008). Both sides are then
   official lines: each is marked unresolved, its last editor is asked, and nothing is held. A finding is
   never dropped because its change no longer waits.
5. **Who is asked:** each waiting change's author, and for an official line its last editor, the person
   behind the newest event that added or edited it (ADR-0006 rule 8); for a line a change has just made,
   that is its author. If nobody is left, only the team owner or the creator can settle it.
6. **Each side is told what the other wrote and why**, quoted exactly, in one `clash.asked` event signed
   with the checker's name. Their words, their reason and the checker's why are separate parts on the
   page, so nothing typed into a step can pass for the checker.
7. **Four answers**, each naming the versions it saw; one given to a version that has since changed is
   refused (ADR-0020 rule 8):
   - **Keep mine** settles nothing on its own (ADR-0020 rule 5).
   - **Accept theirs.** The line's editor accepting settles it and lets the change carry on; their line
     opens in their own draft so they can bring it in line, and it never changes by itself. A waiting
     change's author accepting takes that step out of their change (ADR-0020 rule 4). The author of a
     change already official gets the other version as their own draft, never applied by itself.
   - **Propose something else.** A change's author revises their change, which asks again (ADR-0020
     rule 6). A line's editor gets their words as a draft to send as their own change. Either way the
     proposal is checked as a change of its own; inside this clash it settles nothing.
   - **Not a clash**, with a reason everyone sees, from any side, the team owner or the creator. The
     finding is dismissed and stays in the record.
   It is settled once every side's answer comes to the same version. When everyone has answered and
   they still differ, or nobody is left to answer, the tie-breaker is asked: silence never settles it.
8. **An open found clash holds a waiting change at the deadline**, as a same-step clash does (ADR-0020
   rule 3). Settled or over, the change goes on and becomes official at that time if its round passed. A
   failed or missing check holds nothing (ADR-0008).
9. **Ties:** the team owner settles as today (ADR-0020 rule 7). With no owner, the creator can break a
   tie of either kind with a reason everyone sees (ADR-0006 rule 9).
10. **Every reader sees open clashes**, both versions marked unresolved on the step's lines. Downloads
   carry the official text only.
11. **Every relay and every reply is one event** in the record (ADR-0020 rule 10). As with a same-step
   clash, History shows how it ended: accepted, settled, or "not a clash" with its reason.

## Consequences

- Every change costs one check, the owner's edits and changes official at once included. On Kairan's
  own key that is the owner's spend ([[ADR-0023 Where The Mediator Runs And How It Is Reached]] rule 4
  keeps the pace).
- Two kinds of clash share one set of answers, so the pages and assistants show both the same way.
- A stored clash can outlive its reason. Rule 3 makes such a row over rather than wrong.
- The checker still writes only findings, messages and suggestions; every answer is recorded as the
  person who gave it.
- Asking for a combined version is an event of its own, `clash.combine_asked`, signed by the person who
  asked; a second ask is refused while a combined version is on offer, so the checker is asked once.
- Practice findings are settled the same way but say so (ADR-0031), so a false alarm costs one "not a
  clash" and its reason.
- Revisit if "not a clash" answers become common: that measures the checker's false alarms.

## Related

- Refines: [[ADR-0020 Settling Same-Step Clashes]] · [[ADR-0006 Rules The Spec Leaves Open]] (rules 6, 8
  and 9) · [[ADR-0008 The Mediator Runs After Submit And Only Advises]]
- Builds on: [[ADR-0031 How The Clash Checker Is Picked]]
- Epics: [[Settling A Clash]] · [[Clash Check On Submit]] · [[Wording And Combined Versions]]
