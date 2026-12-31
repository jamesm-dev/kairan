---
title: ADR-0018 Activity Panel Approval Gate And Owner Edits
created: 2026-12-16
updated: 2026-12-23
tags: [adr, decision, agreeing, documents]
status: accepted
decision: Opt-in rounds, owner edits, diffs everywhere
supersedes:
superseded_by:
---

# ADR-0018 Activity Panel Approval Gate And Owner Edits

> [!note] Amended on 2026-12-23
> The panel is now an overview: Pending, Conflicts and the latest three changes, with all of History on the
> activity page. See [[ADR-0047 Activity Panel Is An Overview]].

## Context

On 2026-12-16 the owner asked for three things on a document's page, once the editor and its drafts
existed ([[SOP Editor With Drafts]]):

- a place beside the document showing what is waiting, what clashes and what changed;
- control over whether a change needs agreeing to before it counts;
- a way for the person in charge to fix the text directly, without losing what others are waiting on.

Today a submitted change becomes official at once: [[Approval Rounds]] is planned but not built. The
mediator that finds contradictions in meaning ([[Clash Check On Submit]]) waits for its model choice
([[ADR-0002 Claude As The V1 Mediator]]). Under [[ADR-0013 Roles Are Sets Of Permissions]] rule 11 the
team owner reads every document but edits only through their roles. Kairan has no owner per document
yet: that is [[Gated Documents And Overrides]], Phase 4.

The owner's words: "make sure all the pending, conflict, and history of the document is based on the
words and lines changed so we can accurately show the users what the old before change and then whats
new like github showing code changes of the affected files", and, for editing, "the pending changes to
those lines or words that are updated will stay as is. for history, that update of the owner will
still be audited, recorded, and tied to them the owner for transparency".

## Options

How a change is agreed when agreement is required (asked 2026-12-16):

| Option | Pros | Cons |
|---|---|---|
| Round with deadline | Already planned ([[Approval Rounds]]); nothing waits on one person; silence counts as agreeing | Needs a scheduled closer and a controlled clock in tests |
| Explicit sign-off | Simple: one approver presses Approve, or rejects with a reason | A change can wait forever if nobody looks |
| Both, chosen per gate | Each department picks | About a day more work, and two sets of rules to explain |

What the Conflicts section shows before the mediator exists (asked 2026-12-16):

| Option | Pros | Cons |
|---|---|---|
| Same-step clashes | Free, built now: two waiting changes to the same step | Misses contradictions between different steps |
| Build the AI finder now | Catches contradictions in meaning | Costs per check on the owner's key, needs the model choice first, about a day more |

## Decision

The owner chose the round with a deadline, and same-step clashes for now. The full set, 2026-12-16:

1. **An activity panel on the right of a document's page**, which folds away. Three sections, in
   this order: Pending, Conflicts, History.
2. **Every entry shows its change like a code review.** Old lines are red, new lines green, and the
   words that changed are highlighted inside them. History reads the `before` and `after` that every
   event already keeps per section ([[ADR-0005 One Event Log With Current-State Tables]]), so past
   changes show the same way.
3. **The approval gate.** The team owner switches it on per department, or for the whole team's
   open documents. It is off by default, and off means what happens today: a submitted change is
   official at once. When it is on, a submitted change waits in a round: a 48-hour deadline, silence
   counts as agreeing, and more than half objecting sends it back
   ([[ADR-0006 Rules The Spec Leaves Open]], [[ADR-0007 Deadlines Close On Schedule And On Read]]).
   A document in several departments is gated if any of them is. A change revised after people have
   answered asks them again, and Pending shows the reason given for the revision.
4. **Owner edits.** An Edit control on the document's page switches it to editing in place, for the
   team owner. Their save becomes official at once, without a round, on gated documents too. The
   changes others are waiting on stay exactly as they are. Any that touch a line the owner changed are
   marked "changed by the owner since". History records the edit like any other: the owner's label,
   the time and each line changed. A reason is optional; an empty one is recorded as "Edited directly
   by the owner".
5. **Conflicts, for now, are same-step clashes.** Two waiting changes that edit the same step
   differently clash. Each author sees the other's version and keeps theirs, accepts the other, or
   writes a combined version. No AI is involved. The mediator adds contradictions in meaning later
   ([[Settling A Clash]], [[Wording And Combined Versions]], Phase 2).

Filled in by Claude where the owner's choices were silent, to confirm or change:

6. **"Owner" means the team owner.** Rule 11 of [[ADR-0013 Roles Are Sets Of Permissions]] gains one
   power: the team owner edits any document of the team directly, through owner edits only. Their
   ordinary drafts and submissions still need `doc:edit` from a role, as before. When documents get
   owners of their own ([[Gated Documents And Overrides]]), whether a document's owner edits the same
   way is decided then.
7. **Who answers in a round** is everyone who holds `doc:approve` on the document, except the
   change's author.
8. **A demo document shows all of it**: a long document with at least five members' changes, some
   waiting, one same-step clash, and an owner edit. Its members are made up, with `.test` addresses,
   and it lives in the local data and the tests only.
9. **A waiting change never lands on text it was not written for.** It remembers the text of each
   step it changes. If that step has changed since (by an owner edit or another change), it is not
   applied when its round closes: it goes back to its author, marked "changed by the owner since"
   (or "changed since"), to redo against the current text. So an approved change never quietly
   undoes an owner edit.
10. **Switching the gate** applies to changes submitted afterwards. Rounds already open when it is
    switched off run to their deadline as before.
11. **Only the owner of the document's own team** may make an owner edit or switch a gate, checked
    on the server on every request, and each is one `record()` call in the append-only log.

Added by the owner on 2026-12-16, after trying owner edits:

12. **An owner edit changes the title too**, in the same place and with the same Save. History shows
    the old title against the new one. Links written with an old title keep leading to the document
    ([[ADR-0014 Documents Are Markdown Files]] rule 7), so a title a document has given up cannot be
    given to another one; the document itself can take it back. The control is a pencil beside the
    title, apart from the list of who can see the document. Members still change only the text.

## Consequences

- Rounds become something a team turns on, not the rule for every document. [[SPECS]] gains decision
  18, and [[Approval Rounds]] gains the gate. A team that never turns it on works as Kairan does
  today.
- The team owner can now change any document's text without a round. Every such edit is in the record
  with their label and the lines changed, and the changes waiting on those lines are marked, so
  nothing changes silently. The cost: on a gated document, one person can still decide alone. That
  person is the one who already controls who sees the document.
- One diff, words inside lines, is shared by Pending, Conflicts and History, so the three always agree
  about what changed. It costs a word-level comparison per changed section, which is small for one
  step but has to be capped for very long ones.
- Same-step clashes need no model and no money, but contradictions between different steps go unseen
  until Phase 2.
- History of edits made before this decision shows as diffs too, because every event already keeps
  `before` and `after`.
- Owner edits make the team owner's sign-in worth more: whoever holds it can rewrite every document
  without a round. The record cannot be changed afterwards, which shows it but does not prevent it.
  Asking for the password again before an owner edit is a cheap addition to weigh once owner edits
  exist.
- Revisit if owners edit around the gate so often that rounds lose their meaning, if teams ask for
  sign-off by one named person (the option set aside here), or once documents have owners of their
  own.

## Related

- Amends: [[ADR-0013 Roles Are Sets Of Permissions]] rule 11 (owner edits only)
- Rule 6 settled, and rule 4 changed on documents with owner sign-off, by: [[ADR-0037 Document Owners Sign-Off And Overrides]]
- Builds on: [[ADR-0006 Rules The Spec Leaves Open]] · [[ADR-0007 Deadlines Close On Schedule And On Read]] · [[ADR-0005 One Event Log With Current-State Tables]]
- Epics: [[Document Activity Panel]] · [[Approval Rounds]] · [[SOP Editor With Drafts]] · [[Settling A Clash]] · [[Gated Documents And Overrides]]
