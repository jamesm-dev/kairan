---
title: ADR-0047 Activity Panel Is An Overview
created: 2026-12-23
updated: 2026-12-23
tags: [adr, decision, agreeing, knowing-why]
status: accepted
decision: The panel beside a document shows Pending, Conflicts and the latest three changes, and every change is on the activity page one link away; "Why?" opens beside the text, sharing the panel's width and its edge
supersedes:
superseded_by:
---

# ADR-0047 Activity Panel Is An Overview

## Context

[[ADR-0018 Activity Panel Approval Gate And Owner Edits]] put three sections in the panel beside a document:
Pending, Conflicts and History, all of History in pages. On 2026-12-23 the owner asked for the panel to "show
important things or like a overview and not every activity and when user goes go activity page that's when user
sees every activity", and for "Why?" to "open a side-peek instead of bottom just like the actitivty drawer". Once
they had tried it: "make it like the activity drawer like same min width then user can drag to resize it up to 50%
of the content screen of the document page".

The document page also has the tightest script budget in the app, 80 KB gzipped
([[ADR-0046 Routes Stay In The Browser]]), and every History entry's comparison, answers and paging was part of it.

## Options

For the panel:

| Option | Pros | Cons |
|---|---|---|
| Keep every change in the panel | Everything in one place | A long History buries what the panel is for; the owner asked against it |
| Pending, Conflicts and the latest three changes; everything on the activity page | What needs someone stays first, the latest work is still seen at a glance, and the full History leaves the document page's script | A change older than three, or one old against new, is one tap further |
| Pending and Conflicts only | The smallest panel | Nobody sees at a glance that the document moved |

For "Why?":

| Option | Pros | Cons |
|---|---|---|
| A sheet from the bottom, as before | Works the same on every screen | Covers the text it explains |
| A side peek of its own width | Beside the text | Two widths to learn beside one document |
| A side peek sharing the activity panel's width and edge | Beside the text, with one width, set once | Widening one widens the other |

## Decision

Chosen by the owner on 2026-12-23. The details were filled in by Claude, for the owner to confirm or change:

1. **The panel is an overview**: Pending, Conflicts, then "Latest changes", the newest three, each with who, when
   and the reason. "See all activity" opens the activity page at History.
2. **The activity page keeps everything**: Pending, Conflicts and the whole History, old against new, in pages.
   The document page no longer takes `?older=`.
3. **"Why?" is a side peek** at the right edge from md up, over the panel when that is docked, and a sheet from
   the bottom on a phone. It is as wide as the panel: 22rem until widened, up to half the page beside the sidebar.
   Its left edge widens both, with the pointer or the keyboard, kept in the panel's cookie. It shows without
   script, because the address asks for it; Close and Escape go back to the line.
4. **How changes go out is changed in a sheet**, the form sheet the app shares (`FormSheet`), instead of a
   fold-out under the sentence.

## Consequences

- The panel stays short however long a document lives, and the full History's markup is no longer on the
  document page.
- Tests that read every change, or one old against new, go to the activity page.
- One width serves both panels: the edge is one shared piece (`WidthHandle`).
- Revisit if most visits to a document go on to the activity page: the overview then shows too little.

## Related

- Amends: [[ADR-0018 Activity Panel Approval Gate And Owner Edits]], its first rule
- Epics: [[Document Activity Panel]] · [[Decision Record Beside The Document]] · [[Approval Rounds]]
