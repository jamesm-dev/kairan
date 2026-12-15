---
title: SOP Editor With Drafts
created: 2026-12-15
updated: 2026-12-15
tags: [epic, agreeing]
status: planned
theme: Agreeing On Changes
phase: 1
sources: [Private Drafts And Explicit Submit]
---

# SOP Editor With Drafts

## Outcome

A person creates a document in Markdown, edits it privately, and submits the result with a reason when ready.

## Acceptance criteria

- [ ] Someone holding `doc:edit` makes a document with a title and Markdown text, by typing or pasting, for the whole team or one of their departments (3 pts) ^tsk-fa09f5
- [ ] A private draft holds the whole document as Markdown, edited beside a live preview, and survives closing the browser (5 pts) ^tsk-04d774
- [ ] Kairan turns a Markdown draft into block changes (edit, add, remove, move) against the version it started from, proven by a table of cases (5 pts) ^tsk-2cdc25
- [ ] Nobody else can see a draft or learn what is in it, proven by a test through every route (2 pts) ^tsk-5c9359
- [ ] Submitting needs a reason and shows exactly what will change, block by block, before and after (3 pts) ^tsk-ff980f
- [ ] A draft that looks finished offers "Submit this and raise it for approval?" once, and never for a tiny edit (2 pts) ^tsk-cf5a83
- [ ] A toolbar and shortcuts add headings, lists, bold, italics and links, so nobody has to remember Markdown (2 pts) ^tsk-8eba87
- [ ] Typing `[[` suggests the team's documents the person can read, and a link opens its document; a link to one they cannot read shows as plain text (3 pts) ^tsk-c70d31
- [ ] Markdown is shown safely: raw HTML appears as text, only web, email and internal links work, and Obsidian callouts, checkboxes and links display (3 pts) ^tsk-ec0c00
- [ ] The editor works with a keyboard alone and at phone width (3 pts) ^tsk-e4b98c
- [ ] Every document shows in Kairan's house style (numbered steps on mint squares, the app's headings and colours), whatever was written; a "Kairan style" switch shows it as plain Markdown instead, and the choice is kept (2 pts) ^tsk-b3a525

## Approach

Each section is one top-level Markdown block, and a draft is the whole document's Markdown; on submit Kairan matches its blocks to the version it started from. See [[ADR-0014 Documents Are Markdown Files]], which replaced ADR-0004. A plain text area that works before any script loads, then enhanced with the toolbar, preview and link suggestions. Until [[Approval Rounds]] is built, a submission becomes official at once, with its reason recorded.

## Dependencies

- Blocked by: [[Accounts And Document Access]]

> [!warning] Risks
> - Moving steps while others edit them: positions are stored as their own change, not as side effects.

## Related

- Theme: [[Agreeing On Changes]]
- From: [[Private Drafts And Explicit Submit]] · [[Markdown As The Backbone]] · [[Linked Documents]]
- Decision: [[ADR-0014 Documents Are Markdown Files]] · [[ADR-0015 One House Style For Documents]]
- Phase: 1, in [[ROADMAP]]
