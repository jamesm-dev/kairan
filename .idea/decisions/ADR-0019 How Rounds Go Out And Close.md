---
title: ADR-0019 How Rounds Go Out And Close
created: 2026-12-16
updated: 2026-12-18
tags: [adr, decision, agreeing]
status: accepted
decision: First change at once, later ones grouped
supersedes:
superseded_by:
---

# ADR-0019 How Rounds Go Out And Close

## Context

[[ADR-0018 Activity Panel Approval Gate And Owner Edits]] decides when a change needs agreement and
[[ADR-0006 Rules The Spec Leaves Open]] decides how answers are counted. [[Approval Rounds]] says that
changes go out "at the document's interval", daily by default. None of them says when the interval
starts, whether a group of changes succeeds or fails together, or what happens to a change whose text
has moved on. Building the rounds needed answers.

These were filled in by Claude while building, on 2026-12-16. The first rule was told to the owner
before the work started; all of them are to confirm or change after trying it.

## Options

When a change goes out to the people who answer:

| Option | Pros | Cons |
|---|---|---|
| At a fixed time each day | Everyone knows when to look | The first change on a quiet document waits up to a day for nothing; needs a time zone per team |
| At once when none went out in the last interval, else with the others when it is up | A quiet document is quick, a busy one asks at most once a day; no time zone needed | Two changes sent the same morning go out a day apart |

What is settled together:

| Option | Pros | Cons |
|---|---|---|
| The whole round | One decision to make | One objection holds up changes nobody minds; a revision reopens them all |
| Each change by itself | Each stands on its own answers; a revision restarts only its own time | Changes from one round can close at different times |

## Decision

1. **At most one round goes out per interval.** On a document where none went out in the last interval,
   a submitted change goes out at once. Any more wait, and go out together when the interval is up.
   Choices per document, by the team owner: at once, once a day (the default), every 3 days, once a
   week. Time to answer: 24 hours, 48 hours (the default), 3 days, 1 week.
2. **Each change is settled by its own answers**, in the order of their deadlines.
3. **A change closes early once everyone asked has answered** ([[ADR-0006 Rules The Spec Leaves Open]]
   rule 3). With nobody to ask but its author, it is official at once.
4. **An author who may approve on the document counts as agreeing**, and is not asked.
5. **A revised change starts over**: everyone who may approve by then is asked, with the full time to
   answer. An answer to the version before it is refused, so nobody answers a text they have not read.
6. **What becomes official is the change, not its author's copy of the document.** When the text has
   moved on, the steps it changes are put into the current text. If one of those steps, or the place a
   new step goes, is no longer what it was, the change goes back to its author ([[ADR-0018 Activity Panel Approval Gate And Owner Edits]]
   rule 9). So does one that cannot be put together at all: it never keeps the document from moving on.
   List numbers are closed up around what came or went, and are not words. The number a list starts with
   is, when its author chose it: "16. December" made "17. December" shows as a change, and is kept or
   goes back.
7. **It becomes official at its deadline**, whenever that is noticed: the record and History show that
   time.
8. **A change that went back is kept for its author** until they edit it again, which opens it as their
   draft, or let it go. They can also take a waiting change back themselves.
9. **Opening a change as a draft, and letting one go, write no event**: like saving a draft, they are the
   author's own workspace. Everything others can see does: submitted, sent out, answered, revised, taken
   back, agreed, sent back, the interval changed, the gate switched.
10. **A gate nobody can answer lets changes through.** If no one else may approve on the document, a
    change is official at once, and the Team page says so where the gate is switched.
11. **When nobody who was asked can approve any more, those who can by then are asked**, with the full time
    to answer. Otherwise a change could become official without anyone who could have objected. If some of
    those asked are left, only they count, and people who join later are not added.
12. **One person holds at most 20 changes on a document** that wait or came back to them. It keeps Pending
    readable, and what a document stores within bounds.

## Consequences

- On a quiet document a change can be official as fast as people answer, and on a busy one nobody is
  asked more than once a day.
- Every read of a document first settles what is due on it. That costs one small query when nothing is
  waiting.
- With a small group an objection may not be able to stop a change: with an author who may approve and
  one other person, half is not more than half. Pending says so beside the answers.
- The record says that a change was revised, when and why, but not what its earlier wording was: only the
  latest is kept. Revisit if people need to look back at what they first objected to.
- Nobody agrees to what they were not shown: Pending shows the start of a long change, and it is answered on
  a page that shows all of it. Steps that only get a new number are counted, not listed.
- A date written as a list item ("16. December") is a list item. Closing up a list can still give one
  another number: when the item above it is taken out, or when it happens to follow a list that ends one
  lower. History only counts such a number when the same change also added, removed or moved a step.
  "December 16" has none of this.
- Revisit if people miss changes because they go out at different times of the day, or once reminders
  by email exist and a fixed time makes sense.

## Related

- Amended by: [[ADR-0026 A Waiting Change Goes Back When Its Author Leaves]] (a change also goes back when its author leaves the team)
- Builds on: [[ADR-0018 Activity Panel Approval Gate And Owner Edits]] · [[ADR-0006 Rules The Spec Leaves Open]] · [[ADR-0007 Deadlines Close On Schedule And On Read]] · [[ADR-0005 One Event Log With Current-State Tables]]
- Epics: [[Approval Rounds]] · [[Document Activity Panel]]
