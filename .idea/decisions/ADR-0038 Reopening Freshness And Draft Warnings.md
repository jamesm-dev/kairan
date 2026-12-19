---
title: ADR-0038 Reopening Freshness And Draft Warnings
created: 2026-12-19
updated: 2026-12-20
tags: [adr, decision, agreeing, upkeep]
status: accepted
decision: Reopening a line is a change that points at the entry it questions and shows the line's record before it takes a reason; the scheduled job asks one person per section past its freshness window; a draft remembers the text it started from and the steps it changes, so its author is warned without anyone reading it and chooses before it replaces newer words
supersedes:
superseded_by:
---

# ADR-0038 Reopening Freshness And Draft Warnings

## Context

Two Phase 4 epics keep approved text honest after it is approved:

- [[Reopening Approved Lines]]: anyone who can edit asks to change an approved line, after seeing why it
  says what it says. Its approach: "A reopen is a submission that points at the event it questions."
- [[Freshness And Draft Warnings]]: old sections get confirmed or updated, and long-running drafts find out
  early that the ground moved, "without the draft being read". Its approach: "Both run from the scheduled
  job that closes rounds. Neither uses the AI."

What exists: every line has a record of who changed it and why ([[Decision Record Beside The Document]]);
the scheduled job closes rounds ([[ADR-0007 Deadlines Close On Schedule And On Read]]); a draft whose text
changed under it is refused at submit, and its editor warns that it is out of date
([[SOP Editor With Drafts]]). What is missing is a way in from the record to a change, a clock per section,
and a draft that knows what changed since it began.

On 2026-12-18 and 2026-12-19 the owner asked Claude to build the whole app, testable on a computer. The rules
below fill what the epics leave open. The owner can overturn any of them.

## Options

How a reopen is stored:

| Option | Pros | Cons |
|---|---|---|
| A change, submitted the usual way, plus one entry pointing at the entry it questions | Goes through rounds, clashes and sign-off like any change; nothing new in the event table | A reopen is told apart only by that entry |
| A reopen request that is agreed first and becomes a change later | People could agree to look again before any words exist | Two steps for one question, and a second set of rules to explain |

Who a freshness check asks:

| Option | Pros | Cons |
|---|---|---|
| One person: the last editor while they can still edit, else the document owner, else the team owner | The person most likely to know; always somebody | The last editor may have moved on to other work |
| Everyone who can edit | Nobody is missed | When ten people are asked, nobody answers |

How a draft's author is warned without anyone reading the draft:

| Option | Pros | Cons |
|---|---|---|
| At each save, store which steps the draft changes; warnings read only that list | Warns without opening anyone's words; cheap | The list is only as new as the last save |
| Compare every draft's text when a change comes in | Always current | Reads private drafts, which the epic rules out |

## Decision

Decided by Claude while building Phase 4 on 2026-12-19, under the owner's instruction to build the whole app.
The owner can overturn any of it.

**Reopening a line**

1. **Anyone with `doc:edit` can ask to reopen any line.** Its Reopen page shows the line's record first,
   with who changed it, when, why, and how often it has been reopened, then its current words, and only then
   the form. It works without script. Ordinary drafts still change any line without this step.
2. **The record comes before the reason.** The form carries the newest record entry the person was shown. If
   the record has moved on since, the request is refused and the page shows the record again. A reason of 1
   to 500 characters and new words are both required.
3. **A reopen is a change like any other** plus one `line.reopened` entry that names the entry it questions.
   It follows the document's rules: a round where the gate is on, official at once where it is off, and
   waiting for the owner where sign-off is on ([[ADR-0037 Document Owners Sign-Off And Overrides]]).
4. **Assistants use `request_reopen`.** Without a reason it returns the record, the current words, the
   reopen count and the entry to send back; with a reason, new words and that entry it makes the same
   entries the page makes.

**Freshness**

5. **Every section has a last-reviewed time**, set when its text is added or edited officially or when
   someone confirms it. Sections that existed before start from their newest edit, or from when the document
   was made. Moving a section is not a review.
6. **Each document has a window** of 1, 7, 30, 90, 180 or 365 days, 90 by default, set by the creator, the
   document owner or the team owner, and recorded.
7. **The scheduled job asks one person per section past its window**: the last editor while they can still
   edit, else the document owner, else the team owner. One `record()` per document per run, so one notice
   per person per document; a cap on sections per run; nobody is asked again until the section is reviewed
   and lapses again. Nothing escalates in Phase 4.
8. **The asked person is told it needs them**, a notice that may go into their daily summary. On the
   document's Fresh page the asked person, while they can still read the document, or anyone with
   `doc:edit` on it, confirms it, with an optional note in the record,
   or opens a draft to update it. A confirmation, or an official change to the section, resets its clock
   and closes the ask.
9. **Assistants use `confirm_section`**, with the person's own words as evidence
   ([[ADR-0034 Assistants Work Through Personal Keys]]).
10. **None of the new words count as an assistant's evidence.** Reopen reasons, confirmation notes and
    the notices these send are words an assistant can read, so `respond`'s evidence check compares against
    them as it does every other reason (ADR-0034).

**Drafts**

11. **A draft remembers where it started.** Its first save keeps the official text it was written against,
    and every save works out which steps it changes against that text. Warnings read only that list of
    steps, never the draft's words.
12. **The draft's author is told** when a change touching one of those steps is submitted or becomes
    official. The person who made that change is never told about anyone's draft.
13. **A draft on changed text shows what changed since**: who, when, why, the old words and the new. "Use my
    draft on the new version" keeps the newer words in every step the draft did not change. Where both
    changed a step, the two stand side by side and the author picks one per step before the draft can be
    sent; the review page then says the draft "replaces <who>'s change of <date>". The submission itself
    shows what it replaces, so nothing new goes in the record.
14. **Drafts saved before this** have no starting text and keep today's warning.

## As built

Built in Phase 4 on its branch, 2026-12-20. Details the build settled within the rules above:

- A draft keeps the text it started from and the newest record entry at that moment (migration 0018:
  `draft.base_event_id`, `draft.kept`). What became official since is read from the record after that entry.
- Putting a draft on the new version is one locked step. It is refused when the draft is not behind, and when
  the page sending it is older than the stored draft: nothing is written, and the stored draft is shown.
- A reopen's new words pair to their own line in rounds, on sign-off, on an override and at once, only while
  the change is still exactly one edit of that line.
- The review's marks for steps put back after someone took them out stop after a fixed amount of work, so a
  page load stays quick whatever the draft holds.
- Migration 0018 reaches Supabase only with the owner's yes, after 0015, 0016 and 0017.

> [!warning] Known limits, accepted for Phase 4
> - The due query reads every lapsed section, including asks never answered; bounding it needs a marker in
>   the schema.
> - A first save after the document moved has no base: the old warning and a whole-draft rebase apply.
> - Saving a draft runs up to two comparisons while the document is locked.
> - A draft opened from a change, a suggestion or a found clash has no `touched` steps or base entry until its
>   next save, so no overtaken notice reaches its author before then.
> - Words typed on a page older than the stored draft are refused and are not shown again to copy.
> - An assistant's `save_draft` does not say which saved draft it read, so it can overwrite words saved in the
>   browser at the same version after it read them.
> - A team's first round on a gated document goes out at once, so answers can come before the usual deadline
>   ([[ADR-0019 How Rounds Go Out And Close]]).

## Consequences

- The roadmap's demo works as written: Fay opens a line agreed in December, sees why it says that, and gives
  her reason.
- A reopened line shows how often it has been reopened, which is the epic's answer to the same line being
  questioned over and over.
- `request_reopen` returns a line's whole record: a second way, after `get_decision_record`, to read
  reasons older than the newest ones the evidence check compares. That is the "Old reasons" limit ADR-0034
  already accepts, with one more way in.
- The job does more each run. It is capped per run to stay inside Netlify's 30 seconds, which a computer
  cannot prove; the published site will.
- Freshness needs the job. On a computer it runs every minute under `pnpm dev`, and tests drive it with a
  set clock, so a one-day window can be tried in a test without waiting.
- A draft's starting text is one more copy of the official words per draft: small, and private to its author
  like the draft.
- Revisit if asked people ignore their asks (nothing escalates yet), or if teams want a reopen agreed before
  anyone writes new words.

## Related

- Builds on: [[ADR-0005 One Event Log With Current-State Tables]] · [[ADR-0007 Deadlines Close On Schedule And On Read]] · [[ADR-0019 How Rounds Go Out And Close]] · [[ADR-0034 Assistants Work Through Personal Keys]]
- Companion: [[ADR-0037 Document Owners Sign-Off And Overrides]]
- Epics: [[Reopening Approved Lines]] · [[Freshness And Draft Warnings]]
