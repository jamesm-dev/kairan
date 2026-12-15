---
title: CHANGELOG
created: 2026-12-15
updated: 2026-12-16
tags: [changelog, management]
status: active
---

# CHANGELOG

Nothing has been released. Entries say what was finished and checked on this computer.

## 2026-12-16

Merged into develop through pull requests #3 to #9, each checked on GitHub and on this computer. Not released.

- Sign-in with recovery codes, and wrong passwords slowed down; a spinner while sign-in waits — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md)
- Teams, roles built from permissions, invite links, and removing members — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md)
- Departments, documents placed in them, direct shares, and who can reach each document — [Departments And Document Sharing](../.idea/epics/Departments%20And%20Document%20Sharing.md)
- Choosing who sees a new document while creating it, with invites to outsiders — [Departments And Document Sharing](../.idea/epics/Departments%20And%20Document%20Sharing.md)
- Markdown documents with a private-draft editor, a review before submitting, one house style, and the toolbar and `[[` suggestions — [SOP Editor With Drafts](../.idea/epics/SOP%20Editor%20With%20Drafts.md)
- Titles unique within a team — [Downloads And Obsidian Vaults](../.idea/epics/Downloads%20And%20Obsidian%20Vaults.md)
- GitHub now runs the checks on every push and pull request — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md)

## 2026-12-15

- The `/management` dashboard is built, development only: it answers 404 on the published site. An earlier line said it was put off until Phase 1; the app's Tailwind theme (ADR-0011) gave it what it needed, so it is now built from that theme. It reads `state.json` and `board.db`, and the contract check and the derivation tests pass.

- The first page: an example procedure read from a real database — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md)
- A record of why that nobody can change or delete — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md)
- The scheduled job and the background job — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md)
- 72 labelled disagreements to score the clash checker with, and the command that scores it, not yet run on a model — [Clash Judgement Spike](../.idea/epics/Clash%20Judgement%20Spike.md)
