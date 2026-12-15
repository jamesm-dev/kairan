---
title: Linked Documents
created: 2026-12-15
updated: 2026-12-15
tags: [idea, files]
status: committed
theme: Owning The Files
horizon: now
impact: 3
effort: 2
confidence: 4
epic: SOP Editor With Drafts
---

# Linked Documents

## Pitch

Documents reference each other with Obsidian-style `[[links]]`, so an SOP can point at the policy it
follows, and the team can see how its documents connect.

## Why it might work

- Teams' documents already depend on each other; a link makes the dependency visible.
- Obsidian's graph view draws the links for free once the files are downloaded.

## Why it might not

- Renaming a document breaks links unless Kairan tracks them by document, not by title.
- A link must not reveal a document the reader cannot open.

> [!warning] Riskiest assumption
> Links stay correct through renames without changing other documents' agreed text.

## What would raise confidence

- [ ] Rename a linked document in a test and check every page and download still resolves it.

## Related

- Theme: [[Owning The Files]]
- Epics: [[SOP Editor With Drafts]] · [[Downloads And Obsidian Vaults]]
- Decision: [[ADR-0014 Documents Are Markdown Files]]
- Session: [[2026-12-15 Brainstorm - Documents As Markdown Files]]
