---
title: CHANGELOG
created: 2026-12-15
updated: 2026-12-18
tags: [changelog, management]
status: active
---

# CHANGELOG

Nothing has been released. Entries say what was finished and checked on this computer.

## 2026-12-18

Merged into develop through pull requests #41 to #43. The checks pass on this computer for develop at c5b3cf5, the same app files as 4edada1. Not released.

- A change still waiting goes back to its author when the team owner removes them or they delete their account, and never becomes official without them; History says why — [Approval Rounds](../.idea/epics/Approval%20Rounds.md), [ADR-0026](../.idea/decisions/ADR-0026%20A%20Waiting%20Change%20Goes%20Back%20When%20Its%20Author%20Leaves.md)
- GitHub checks pull requests that change the app again, within GitHub Free's allowance, and skips those that change only notes; it runs none until the account's billing hold is cleared. The pre-push checks stay — [Walking Skeleton](../.idea/epics/Walking%20Skeleton.md), [ADR-0027](../.idea/decisions/ADR-0027%20App%20Checks%20On%20GitHub%20For%20Code%20Pull%20Requests.md)

## 2026-12-17

Merged into develop through pull requests #10 to #39, on 16 and 17 December. The checks pass on this computer for develop at 65968fe; GitHub's last passed at 481259b, before ADR-0025 took them off GitHub. Not released.

- Downloads as Markdown, a web page, PDF or Word, in Kairan's style or plain, and a calmer documents list with a search — [Downloads And Obsidian Vaults](../.idea/epics/Downloads%20And%20Obsidian%20Vaults.md)
- New documents save themselves as private drafts, and Word, PDF, web page, Markdown and text files import as drafts, a taken title numbered 2.0, 3.0…, even one another document gave up in a rename — [SOP Editor With Drafts](../.idea/epics/SOP%20Editor%20With%20Drafts.md)
- The new-document drawer shows who will see it, as the document then does — [Departments And Document Sharing](../.idea/epics/Departments%20And%20Document%20Sharing.md)
- A panel beside each document with Pending, Conflicts and History, every change shown old against new; it widens, folds away and opens as a page of its own — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md)
- The team owner edits a document and its title in place, official at once and recorded as theirs; links written with an old title still lead to it — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md), [Downloads And Obsidian Vaults](../.idea/epics/Downloads%20And%20Obsidian%20Vaults.md)
- Approval the team owner switches on for a department or the whole team: a change waits 48 hours for answers, silence counts as agreeing, more than half objecting sends it back, and the Dashboard lists what waits for you — [Approval Rounds](../.idea/epics/Approval%20Rounds.md)
- Two waiting changes to the same step are settled under Conflicts: keep yours, accept the other's or write a combined version, and the team owner settles a tie — [Document Activity Panel](../.idea/epics/Document%20Activity%20Panel.md)
- Calmer Dashboard, Account and Team pages, like the documents list; no task in the plan
- On the Account page, each as a row that opens a sheet: change your password, which signs out your other browsers; delete your account in a red Danger zone, once you are alone in your team if you own it; and, for the team owner, the team's own AI key from Anthropic, OpenAI, Google, Mistral, xAI or DeepSeek, which nothing uses yet — [Accounts And Document Access](../.idea/epics/Accounts%20And%20Document%20Access.md), [Own AI Key Per Workspace](../.idea/epics/Own%20AI%20Key%20Per%20Workspace.md)
- Each browser in the tests has its own preview server and database; no task in the plan
- On Supabase, each with the owner's yes: migration 0008 (approval) on 2026-12-16; on 2026-12-17, 0009 (Conflicts, four new empty columns), 0010 (the mark on a deleted account, and the team key's table) and 0011 (the key's company, one of the six). Checked there afterwards: 12 migrations recorded, no key saved
- The checks run before each push on this computer, no longer on GitHub, and a test left marked `.only` now fails them; no task in the plan — [ADR-0025](../.idea/decisions/ADR-0025%20Checks%20Run%20Before%20Each%20Push%20Not%20On%20GitHub.md)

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
