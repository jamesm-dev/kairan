---
title: CHANGELOG
created: 2026-12-15
updated: 2026-12-17
tags: [changelog, management]
status: active
---

# CHANGELOG

Nothing has been released. Entries say what was finished and checked on this computer.

## 2026-12-17

Merged into develop through pull requests #10 to #25, on 16 and 17 December. GitHub's checks pass on develop at 6948dae. Not released.

- Downloads as Markdown, a web page, PDF or Word, in Kairan's style or plain, and a calmer documents list with a search — [Downloads And Obsidian Vaults](../.idea/epics/Downloads%20And%20Obsidian%20Vaults.md)
- New documents save themselves as private drafts, and Word, PDF, web page, Markdown and text files import as drafts — [SOP Editor With Drafts](../.idea/epics/SOP%20Editor%20With%20Drafts.md)
- The new-document drawer shows who will see it, as the document then does — [Departments And Document Sharing](../.idea/epics/Departments%20And%20Document%20Sharing.md)
- A panel beside each document with Pending, Conflicts and History, every change shown old against new; it widens, folds away and opens as a page of its own — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md)
- The team owner edits a document and its title in place, official at once and recorded as theirs; links written with an old title still lead to it — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md), [Downloads And Obsidian Vaults](../.idea/epics/Downloads%20And%20Obsidian%20Vaults.md)
- Approval the team owner switches on for a department or the whole team: a change waits 48 hours for answers, silence counts as agreeing, more than half objecting sends it back, and the Dashboard lists what waits for you — [Approval Rounds](../.idea/epics/Approval%20Rounds.md)
- Two waiting changes to the same step are settled under Conflicts: keep yours, accept the other's or write a combined version, and the team owner settles a tie — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md)
- Calmer Dashboard, Account and Team pages, like the documents list; no task in the plan
- On Supabase, each with the owner's yes: migration 0008 (approval) on 2026-12-16, and 0009 (Conflicts) on 2026-12-17, four new empty columns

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
