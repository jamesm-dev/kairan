---
title: ADR-0015 One House Style For Documents
created: 2026-12-15
updated: 2026-12-15
tags: [adr, decision, files]
status: accepted
decision: One house style, a plain switch
supersedes:
superseded_by:
---

# ADR-0015 One House Style For Documents

## Context

[[ADR-0014 Documents Are Markdown Files]] made Markdown the skeleton of every document. Once the
pages rendered Markdown, the owner found them plainer than the walking skeleton's steps (numbers on
mint squares, the app's headings) and asked on 2026-12-15 for that look back: Kairan is about keeping
documents updated and collated by the people working on them, not about styling them freely, so every
document should look like the rest of the app. The owner then asked for a way to turn that style off
for a reader who would rather see the Markdown as written, and for HTML and PDF downloads to ask which
of the two to use.

The editor's review raised two more points that needed the owner's word: the "title taken" answer
reveals that a document exists, and drafts write no events.

## Options

| Option | Pros | Cons |
|---|---|---|
| One house style, nothing else | Every document looks the same and like the app | A reader who wants ordinary Markdown has no way to see it |
| House style, with a reader's switch to plain Markdown | Consistent by default; plain on request; no author styling | Two stylesheets to keep up |
| Apply styling written into the document (raw HTML, `style`) | Authors control the look | Breaks the safe-rendering rule ([[ADR-0014 Documents Are Markdown Files]], rule 9): raw HTML is how pages get attacked |

Where the switch is kept:

| Option | Pros | Cons |
|---|---|---|
| A cookie per browser, read by the server | No flash on first paint; no table, no migration, no event; the sidebar does the same | Not carried to another device |
| A setting on the account | Follows the person | A migration and an event for a viewing preference |

Titles (asked of the owner on 2026-12-15):

| Option | Pros | Cons |
|---|---|---|
| Unique per team, ignoring case | A `[[link]]` and a file name always mean one document | Someone who may edit can learn that a title is taken, even for a document they cannot read |
| The same title allowed in different departments | Hides that a document exists | Links and the Obsidian download must choose between documents (about half a day more) |

## Decision

House style by default, with a reader's switch to plain Markdown, kept in a cookie. The owner's
choices, 2026-12-15:

1. **Markdown is the skeleton; Kairan styles it.** Every document shows in one house style that matches
   the app: top-level numbered steps on mint squares with a hairline between them, headings in the
   display font, tinted callouts, tables with lines between rows. No styling written into a document is
   ever applied: `render()` keeps showing raw HTML as text and writes no `style` attribute.
2. **A "Kairan style" switch** beside a document's summary line shows documents as plain Markdown
   instead: ordinary numbers and bullets, ruled headings, tables with every border, callouts the way
   Obsidian draws them. Turning it off never applies author styling. The choice is the reader's, per
   browser, in the cookie `kairan_look`, which the server reads so the first paint is right. It also
   drives the editor's preview, so the page and the preview never disagree.
3. **Downloads as HTML or PDF always ask** whether to keep Kairan's style or give the Markdown as
   written in the plain look (tsk-532b65). The `.md` download is the Markdown itself, unchanged.
4. **Titles stay unique per team**, ignoring case; another team may use the same title. Taking a title
   that exists tells someone who holds `doc:edit` that a document with exactly that title exists in
   their team, even one they cannot read: nothing about its text, departments or owner. Accepted by
   the owner as the cost of links by title. Every other "no" stays the same 404
   ([[ADR-0013 Roles Are Sets Of Permissions]]).
5. **Drafts write no event.** Saving and discarding a private draft change nothing anyone else can see,
   so they are the one exception to [[ADR-0005 One Event Log With Current-State Tables]]. Submitting
   records every change, with its reason, through `record()`. Making a document records its creation,
   each first block, and its placement.

## Consequences

- Documents look like the app with no work from their authors, and a pasted document from anywhere
  takes the same look.
- Two stylesheets, `md-kairan` and `md-plain`, share one renderer; the renderer adds the step numbers
  (`<li value>`) so both can draw them.
- The switch is per browser: a reader who changes device picks again. Revisit if people ask for it to
  follow them, or for a plain look set per document by its owner.
- A title can be probed by someone who may edit. Revisit if a customer's documents' titles are
  themselves secret.
- The replay of the event log cannot rebuild drafts, by design: they are not shared state.

## Related

- Extends: [[ADR-0014 Documents Are Markdown Files]]
- Epics: [[SOP Editor With Drafts]] (tsk-b3a525), [[Downloads And Obsidian Vaults]] (tsk-532b65)
- Ideas: [[Markdown As The Backbone]], [[Downloads In Any Format]]
