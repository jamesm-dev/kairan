---
title: Markdown As The Backbone
created: 2026-12-15
updated: 2026-12-15
tags: [idea, files]
status: committed
theme: Owning The Files
horizon: now
impact: 4
effort: 3
confidence: 4
epic: SOP Editor With Drafts
---

# Markdown As The Backbone

## Pitch

Every document is a Markdown file, written and edited as plain Markdown, with no drag-and-drop or
block editor. The owner's words: many apps do that; Kairan keeps documents updated, aligned and
collated.

## Why it might work

- Markdown outlives any tool, and the file a team downloads is exactly the text they agreed on.
- A text editor with a preview is small, fast on a phone, and keeps Kairan from growing into a word
  processor.

## Why it might not

- People who never met Markdown may find raw syntax harder than a formatting bar.
- Agreement works line by line, so Kairan must find which lines a Markdown edit changed.

> [!warning] Riskiest assumption
> Matching a Markdown draft's blocks to the official ones finds the change the person meant.

## What would raise confidence

- [ ] Show a non-technical tester a Markdown editor with a small toolbar and time their first edit.

## Related

- Theme: [[Owning The Files]]
- Epic: [[SOP Editor With Drafts]] · Decision: [[ADR-0014 Documents Are Markdown Files]]
- Builds on: [[Private Drafts And Explicit Submit]] · See also: [[More Document Types]]
- Session: [[2026-12-15 Brainstorm - Documents As Markdown Files]]
