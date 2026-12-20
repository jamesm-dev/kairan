---
title: ADR-0037 Document Owners Sign-Off And Overrides
created: 2026-12-19
updated: 2026-12-20
tags: [adr, decision, agreeing]
status: accepted
decision: A document can name an owner whose sign-off is a wait after agreement and before the text is official; an objection can be overridden only with a reason everyone involved is told, by the document owner, the team owner or a holder of the new doc:override permission
supersedes:
superseded_by:
---

# ADR-0037 Document Owners Sign-Off And Overrides

## Context

[[Gated Documents And Overrides]] (Phase 4) gives a document an owner whose approval is the last step, and
makes every override public. Three earlier decisions left parts of it open:

- [[ADR-0018 Activity Panel Approval Gate And Owner Edits]] rule 6 made "owner" mean the team owner, and
  left to this epic whether a document's own owner edits directly. It also already uses "gate" for the team
  owner's switch that sends changes into rounds (rule 3).
- [[ADR-0013 Roles Are Sets Of Permissions]] said that when the override is built, "overriding becomes its
  own permission rather than a role's name". The epic names "an owner or an Admin", and Admin is a role a
  team makes, not a built-in one.
- [[ADR-0006 Rules The Spec Leaves Open]] rule 7 sends a clash settled after the deadline "to the owner on a
  gated document", and rule 9 lets the creator break ties when there is no owner.

On 2026-12-18 the owner asked Claude to "build the whole project, in a way that I can still test them
locally", and on 2026-12-19 to "build the whole app, all phases until app is fully complete". The rules below
fill what the spec and the epic leave open.

## Options

Where the owner's sign-off sits:

| Option | Pros | Cons |
|---|---|---|
| A wait after agreement: an agreed change stays waiting, marked as waiting for the owner since a time | The same shape as a change held by a clash ([[ADR-0020 Settling Same-Step Clashes]] rule 3), so Pending, clashes and the stale-text guard keep working | One more reason a change waits, to explain on the page |
| A second round with the owner as its one approver | Reuses rounds | Silence agrees in a round, so silence would stand in for the owner: the opposite of sign-off |
| The owner approves before the round | The owner sees it first | Asks the owner about changes the team would send back anyway |

Who may override an objection:

| Option | Pros | Cons |
|---|---|---|
| A role's name, "Admin", as the epic words it | What the epic says | ADR-0013 ruled out roles named in code; a team may have no Admin, or call it something else |
| A permission, `doc:override`, plus the document owner and the team owner | A team gives it to whichever role it likes; the people already answerable for the document can always do it | A fifth permission that every permission list, test and the roles editor must know |

Whether a document owner edits directly, as the team owner does:

| Option | Pros | Cons |
|---|---|---|
| Yes | Fast fixes | Two people per document who change text without a round, and the second is anyone a creator picks |
| No: their own changes follow the document's rules, but need no separate sign-off | Direct edits stay one person's power, as ADR-0018 set them | The owner waits for a round like everyone else |

## Decision

Decided by Claude while building Phase 4 on 2026-12-19, under the owner's instruction to build the whole app.
The owner can overturn any of it.

1. **The name is "owner sign-off"**, on the page and in the code. "Gated" keeps meaning the team owner's
   approval gate (ADR-0018 rule 3), which sends changes into rounds. Sign-off is separate, and can be on with
   the gate off. The roadmap's "gated document" in Phase 4 means a document with sign-off on.
2. **Who sets it.** A document has at most one owner and a sign-off switch, off by default. The creator and
   the team owner set both on the document's Owner page; each change is one entry with the old and new value
   and an optional reason. The owner must be a current member who can read the document, and sign-off needs
   an owner. The creator holds these powers only while they can still read the document, and every one
   of them is checked on the server on each request.
3. **What waits.** With sign-off on, no change by anyone but the document owner becomes official without
   the owner's yes, whichever way it would have:
   - a change submitted with the gate off waits for the owner at once;
   - a change whose round passes waits instead of becoming official, and so does one whose clash is settled
     after the deadline (ADR-0006 rule 7);
   - the team owner's direct edit waits too, unless the team owner is the document owner. This changes
     ADR-0018 rule 4 on documents with sign-off.
   The change stays waiting, and Pending shows every reader "Waits for <owner> since <time>". Kairan records
   when the wait began, in a quiet entry, and tells the owner.
4. **The owner's own changes** follow the document's rules, a round or none, and need no separate sign-off.
   A document owner gets no direct edit: ADR-0018 rule 6 stays with the team owner.
5. **Approve or reject.** Approving, with an optional reason, makes the change official exactly as it would
   have become, or sends it back marked "changed since" when its text no longer fits (ADR-0018 rule 9).
   Rejecting needs a reason of 1 to 500 characters and sends the change back marked "rejected by the owner".
   Both name the revision they were given to, and one given to an older revision is refused.
6. **When the owner is gone**, having left the team or lost access to the document, the team owner decides
   the waiting changes until a new owner is set, and Pending says so.
7. **Switching sign-off off** leaves waiting changes waiting for the owner. It applies to changes that would
   become official afterwards, as switching the gate does (ADR-0018 rule 10).
8. **Overrides.** A change sent back because more than half objected can be made official anyway, with a
   reason of 1 to 500 characters, by the document owner, the team owner or anyone holding `doc:override` on
   the document. Only while its author has not picked it up again or let it go, and only while its text
   still fits. It is recorded as an override with its reason. On a document with sign-off, an override by
   anyone but the owner waits for the owner instead.
9. **Everyone involved is told** of an override, with its reason: the change's author, everyone asked in
   that round, and the document owner. Every reader sees the reason in History.
10. **`doc:override` is the fifth permission**, added with the migration and the code that checks it
    (ADR-0013 rule 1). No built-in role has it. A team that wants "an owner or an Admin" gives it to a role
    it makes, or adds it to a built-in one, which as ever cannot be taken back.
11. **Ties.** The document owner settles a same-step clash, or a found clash's tie, on their document, with
    a reason everyone sees ([[ADR-0032 Settling Clashes The Checker Finds]] rule 9). The team owner keeps
    that power. The creator keeps it only where there is no owner (ADR-0006 rule 9).
12. **Assistants** approve and reject through `respond`, with the person's own words as evidence
    ([[ADR-0034 Assistants Work Through Personal Keys]]), and see what waits for the owner in `get_pending`.
    Setting an owner or sign-off, and overriding, stay on the web. Each decides the last word over other
    people, and ADR-0034's evidence check cannot tell words an assistant made up from the person's own, so a
    person does these at the page.
13. **Each of these is one `record()` call** ([[ADR-0005 One Event Log With Current-State Tables]]).

## As built

Built in Phase 4 on its branch, 2026-12-20. Details the build settled within the rules above:

- Rule 11, ties: the creator breaks a tie only when the named owner cannot act and the team owner has left the
  team. A document owner who can act, else the team owner, breaks it first.
- A yes from the owner is refused while an open clash includes the change: the clash is settled first.
- A team owner's title-only change on a document with sign-off is official at once; only text waits.
- The owner cannot be taken away while sign-off is on or while a change waits for them.
- A step taken out of a change that waits for the owner (a clash settled for the other version) raises the
  change's revision, so an answer given to the older page is refused.
- An override is refused on an archived document, and when it would form a clash with a waiting change; it is
  not offered then either. One History entry shows a decision with what it made of its change.
- The Owner page lists the first 50 members who can read the document, with a search for the rest. Every
  reader finds it from Pending, under "Owner and sign-off".
- Migration 0017 holds the owner, sign-off and freshness columns. It reaches Supabase only with the owner's
  yes, after 0015 and 0016.

> [!warning] Known limits, accepted for Phase 4
> - A team owner who starts standing in because the owner lost access is told by no event; Pending shows them
>   Approve and Reject.
> - When the named owner and the team owner are both gone, changes waiting for sign-off stall until a new
>   team owner names an owner.
> - An assistant's list of decisions (`get_pending`) reads at most 30 documents; past that, a stand-in decision
>   can be missing there, and Pending on the web still shows it.
> - A team owner, or a holder of `doc:override`, can override objections to their own change.
> - Someone else's override of the document owner's own change waits for that owner.
> - `doc:override` stays with its holders on an archived document; the override itself is refused there.
> - An override that waits for the owner shows in History without its steps; the owner's answer shows them.

> [!question] For the owner
> - Overriding and setting an owner or sign-off stay on the web (rule 12). Keep it so?
> - A creator can name themselves owner. Keep it so?
> - A team owner's title-only change stays immediate on a document with sign-off. Keep it so?

## Consequences

- A document with sign-off changes only with one named person's yes, which is what the epic asks. It is
  also what the epic's risk names: an absent owner stalls changes. The wait shows its age to every reader,
  the owner is always told live and by email, and the team owner steps in when the owner leaves. A present
  but slow owner has no deadline; revisit if waiting changes pile up.
- An override is rank beating agreement. Each one costs a reason that every reader sees and that reaches
  everyone who answered. The roadmap's early sign to watch: trial teams leave sign-off off.
- A creator can name themselves owner, which gives them sign-off, overrides and tie-breaks on that
  document without `doc:override`. That follows the epic's "an owner or an Admin"; it is the owner's to
  confirm.
- Every permission list in the code and the tests grows by one, and the roles editor offers it.
- An owner's or an overrider's reason is their own words, so it never counts as an assistant's evidence
  (ADR-0034).
- Migration 0017 adds the owner, the switch, the wait and the permission. It reaches Supabase only after
  0015 and 0016, with the owner's yes.

## Related

- Settles: [[ADR-0018 Activity Panel Approval Gate And Owner Edits]] rule 6, and changes its rule 4 on documents with sign-off
- Carries out: [[ADR-0013 Roles Are Sets Of Permissions]] on overrides · applies [[ADR-0006 Rules The Spec Leaves Open]] rules 7 and 9
- Builds on: [[ADR-0005 One Event Log With Current-State Tables]] · [[ADR-0019 How Rounds Go Out And Close]] · [[ADR-0020 Settling Same-Step Clashes]] · [[ADR-0032 Settling Clashes The Checker Finds]] · [[ADR-0034 Assistants Work Through Personal Keys]]
- Companion: [[ADR-0038 Reopening Freshness And Draft Warnings]]
- Epic: [[Gated Documents And Overrides]]
