---
title: ADR-0006 Rules The Spec Leaves Open
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision]
status: accepted
decision: Author counts as agreeing; a round closes early once all answer
supersedes:
superseded_by:
---

# ADR-0006 Rules The Spec Leaves Open

## Context

The spec's twelve rules leave gaps the code has to fill. Each answer below follows the spec's stated
leaning: changes pass by default, dissent is recorded, people decide.

## Decision

1. **Who is involved:** everyone with edit access when the round goes out. Viewers are not counted.

   > [!note] Changed on 2026-12-15
   > Now everyone holding `doc:approve` on the document when the round goes out; an author who can
   > edit but not approve is not counted. See [[ADR-0013 Roles Are Sets Of Permissions]].
2. **The author counts**, and is recorded as agreeing with their own change.
3. **A round closes early** once everyone involved has answered. On a document with one person, a
   submission is official at once, after its clash check.
4. **Exactly half objecting passes.** The spec says "more than half".
5. **Joining or leaving mid-round:** someone who joins is first counted in the next round; someone
   removed stops counting, and both are recorded.
6. **Silence never settles a clash.** It agrees to a change, but a contradiction stays marked
   unresolved until a person settles it.
7. **A clash settled before the deadline** stays in its round. One settled after becomes official at
   once, or goes to the owner on a gated document.
8. **A change that contradicts an official line** also asks that line's last editor, as in the spec's
   example message.
9. **With no owner, the creator breaks ties.** The published spec says so. The spec document still has
   an open comment asking whether it should; the owner confirmed it on 2026-12-15.
10. **Deadlines** are stored in UTC and shown in each reader's own time zone.

Approved by the owner with the plan on 2026-12-15.

## Consequences

- Each rule is one test in the rules module, named after its number here.
- Rule 3 makes Kairan usable by one person with agents, without waiting two days for themselves.
- Changing a rule later affects only rounds not yet closed.

## Related

- Epics: [[Approval Rounds]], [[Settling A Clash]]
