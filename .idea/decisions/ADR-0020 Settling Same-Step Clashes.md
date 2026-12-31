---
title: ADR-0020 Settling Same-Step Clashes
created: 2026-12-17
updated: 2026-12-17
tags: [adr, decision, agreeing, clashes]
status: accepted
decision: A clash waits for people, never for silence
supersedes:
superseded_by:
---

# ADR-0020 Settling Same-Step Clashes

## Context

[[ADR-0018 Activity Panel Approval Gate And Owner Edits]] rule 5 says what a clash is for now: two
waiting changes that edit the same step differently, where each author keeps theirs, accepts the other,
or writes a combined version. [[ADR-0006 Rules The Spec Leaves Open]] rules 6, 7 and 9 say that silence
never settles one, what happens to one settled late, and who breaks a tie. They do not say what an
answer does to a change that also touches other steps, whether a combined version asks people again, or
what becomes of more than two versions. Until now the change with the earlier deadline won, and the
other went back to its author.

The owner was told the main rules before the work started, on 2026-12-17. The details were filled in by
Claude while building, and all of it is to confirm or change after trying it.

## Options

What happens when the time to answer is up and the clash is still open:

| Option | Pros | Cons |
|---|---|---|
| The first one counts, the other goes back | Nothing ever waits on a person | Whoever was quicker wins, and silence settles the clash |
| Both wait until a person settles it | Keeps rule 6 of ADR-0006 | Two people who do not answer hold up both changes, until the team owner steps in |

What a combined version does to the round:

| Option | Pros | Cons |
|---|---|---|
| It stays in its round | Quick | People agree to words they were never shown |
| It asks everyone again, as any revision does | Nobody agrees to what they were not shown | Up to two more days |

## Decision

1. **A clash is one step and every version of it**, from waiting changes of at least two people, where
   the versions are not all the same. Rewording a step and taking it out are versions of it, and so is
   replacing it with wholly other words. Numbers and blank lines do not count. Moving a step, or adding
   one beside it, is not a version of it.
2. **It is worked out from what waits, never stored.** It is over as soon as the versions are the same
   or one is left: accepted, taken back, sent back or revised away. A change that no longer fits the
   text has no part in one.
3. **Nothing in a clash becomes official until it is settled.** A change that people agreed to meanwhile
   is held, and becomes official the moment the clash is settled, at that time.
4. **Accepting another version takes that one step out of the author's own change.** The rest goes on in
   its round, with the answers it has. A change with nothing left ends.
5. **Keeping one's own settles nothing.** The others see it. A version with new words asks the author
   again; one that drops out does not.
6. **A combined version becomes its author's version of the step**, so it is a revision
   ([[ADR-0019 How Rounds Go Out And Close]] rule 5): everyone who may approve is asked again with the
   full time, and the other authors answer it like any version. It is one step; more than that is
   written by revising the change.
7. **The team owner can settle a clash at any time** by choosing a version, and is asked to once every
   author keeps theirs or a change in it is held. The other versions are given up. A change that loses
   all it had that way goes back to its author, who can start again from it.
8. **An answer names the versions it was given to.** If one has changed since, it is refused.
9. **Everyone who can read the document sees its clashes**, and only their authors and the team owner
   answer them.
10. **Every answer is in the record**: kept, combined, given up, accepted and settled. History shows the
    last two, with the version that was taken.

## Consequences

- Two people who never answer hold up both of their changes. The team owner sees it on their Dashboard
  once the time is up.
- One person's own two changes to a step are not a clash: the first counts and the second goes back, as
  before. So does the second of two people's identical changes.
- A step taken out of a change after people agreed to it does not ask them again: what is left is what
  they were shown.
- No model is called and nothing is paid for. Contradictions between different steps stay unseen until
  [[Clash Check On Submit]].
- A clash is a set of versions, not a pair, so [[Settling A Clash]] can put the mediator's findings in
  the same place.
- Revisit if clashes stay open for long, or if asking again after a combined version proves too slow.

## Related

- Builds on: [[ADR-0018 Activity Panel Approval Gate And Owner Edits]] · [[ADR-0019 How Rounds Go Out And Close]] · [[ADR-0006 Rules The Spec Leaves Open]]
- Epics: [[Document Activity Panel]] · [[Approval Rounds]] · [[Settling A Clash]]
