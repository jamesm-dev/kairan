---
title: SOP Editor With Drafts
created: 2026-12-15
updated: 2026-12-19
tags: [epic, agreeing]
status: done
theme: Agreeing On Changes
phase: 1
sources: [Private Drafts And Explicit Submit]
---

# SOP Editor With Drafts

## Outcome

A person creates a document in Markdown, edits it privately, and submits the result with a reason when ready.

## Acceptance criteria

- [x] Someone holding `doc:edit` makes a document with a title and Markdown text, by typing or pasting, for the whole team or one of their departments — verified by editor.test.ts (createDocument) and editor.e2e.ts, 06ad430, 2026-12-16 (3 pts) ^tsk-fa09f5
- [x] A private draft holds the whole document as Markdown, edited beside a live preview, and survives closing the browser — verified by editor.test.ts (saveDraft) and editor.e2e.ts (kept over a reload), 06ad430, 2026-12-16 (5 pts) ^tsk-04d774
- [x] Kairan turns a Markdown draft into block changes (edit, add, remove, move) against the version it started from, proven by a table of cases — verified by diff.test.ts (a table of cases and a property test), 06ad430, 2026-12-16 (5 pts) ^tsk-2cdc25
- [x] Nobody else can see a draft or learn what is in it, proven by a test through every route — verified by editor.test.ts, access.e2e.ts and editor.e2e.ts (the same answer for every draft route), 06ad430 and f7292ed, 2026-12-16 (2 pts) ^tsk-5c9359
- [x] Submitting needs a reason and shows exactly what will change, block by block, before and after — verified by editor.test.ts (submitDraft) and editor.e2e.ts (the review needs a reason), 06ad430, 2026-12-16 (3 pts) ^tsk-ff980f
- [x] A draft that looks finished offers "Submit this and raise it for approval?" once, and never for a tiny edit — verified by finished.test.ts and editor-keyboard.e2e.ts, 81356d6, 2026-12-19 (2 pts) ^tsk-cf5a83
- [x] A toolbar and shortcuts add headings, lists, bold, italics and links, so nobody has to remember Markdown — verified by editor.e2e.ts (the toolbar and shortcuts), 7fef221 and 6bf111d, 2026-12-16 (2 pts) ^tsk-8eba87
- [x] Typing `[[` suggests the team's documents the person can read, and a link opens its document; a link to one they cannot read shows as plain text — verified by editor.e2e.ts ([[ suggests only readable documents) and render.test.ts (plain text otherwise), 7fef221, 2026-12-16 (3 pts) ^tsk-c70d31
- [x] Markdown is shown safely: raw HTML appears as text, only web, email and internal links work, and Obsidian callouts, checkboxes and links display — verified by render.test.ts (render is safe), 06ad430, 2026-12-16 (3 pts) ^tsk-ec0c00
- [x] The editor works with a keyboard alone and at phone width — verified by editor-keyboard.e2e.ts (a keyboard alone, at phone width), 81356d6, 2026-12-19 (3 pts) ^tsk-e4b98c
- [x] Every document shows in Kairan's house style (numbered steps on mint squares, the app's headings and colours), whatever was written; a "Kairan style" switch shows it as plain Markdown instead, and the choice is kept — verified by document.e2e.ts and editor.e2e.ts (the Kairan style switch, kept), 06ad430, d64b1e7 and 7fef221, 2026-12-16 (2 pts) ^tsk-b3a525
- [x] A new document saves itself as a private draft while it is written and when the page is left; the author finds it under "Your drafts", continues or discards it, and creating the document removes it — verified by new-drafts.test.ts (private to its author, discarded, removed when the document is created) and drafts.e2e.ts (saved while typing and on leaving, under Your drafts), b58090c and bc88de3, 2026-12-17 (3 pts) ^tsk-74b8e4
- [x] Beside "New document", a person imports a Word, PDF, web page, Markdown or text file up to 5 MB; it becomes a draft of a new document with its title and Markdown (a taken title gets the next free number: 2.0, 3.0…), and says what could not be kept — verified by import.test.ts (each of the five formats, what was dropped and left out, a too-big upload refused), new-drafts.test.ts (a draft with its title and Markdown; 2.0 then 3.0, counting on from a number, and a title another document gave up in a rename), drafts.e2e.ts (Markdown, Word and PDF imported in the browser, a file too big refused before it is sent), b58090c, 3943886, 2026-12-17 (5 pts) ^tsk-bd7756
- [x] An import refuses unsupported, broken, protected, oversized and booby-trapped files in plain words, within bounded memory and time, proven by tests — verified by import.test.ts (unsupported, broken, password-protected, oversized files and zip bombs), form-limit.test.ts (bounded memory) and drafts.e2e.ts, 81356d6, 2026-12-19 (2 pts) ^tsk-7c6b81

## Approach

Each section is one top-level Markdown block, and a draft is the whole document's Markdown; on submit Kairan matches its blocks to the version it started from. See [[ADR-0014 Documents Are Markdown Files]], which replaced ADR-0004. A plain text area that works before any script loads, then enhanced with the toolbar, preview and link suggestions. Until [[Approval Rounds]] is built, a submission becomes official at once, with its reason recorded.

## Dependencies

- Blocked by: [[Accounts And Document Access]]

> [!warning] Risks
> - Moving steps while others edit them: positions are stored as their own change, not as side effects.

## Related

- Theme: [[Agreeing On Changes]]
- From: [[Private Drafts And Explicit Submit]] · [[Markdown As The Backbone]] · [[Linked Documents]]
- Decision: [[ADR-0014 Documents Are Markdown Files]] · [[ADR-0015 One House Style For Documents]] · [[ADR-0017 Importing Files Into New Drafts]]
- Phase: 1, in [[ROADMAP]]
