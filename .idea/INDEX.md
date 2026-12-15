---
title: INDEX
created: 2026-12-15
updated: 2026-12-15
tags: [moc]
status: active
---

# Idea Vault

> [!abstract] State
> **Spec:** [[SPECS]] (active) · **Roadmap:** [[ROADMAP]] (active) · 26 ideas across 6 themes ·
> 16 epics in 6 phases · 81 tasks, 7 done. Phase 0 is being built in `app/`.

## Themes

- [[Agreeing On Changes]] — Teams keep several versions of one document because there is no light way to turn many edits into one agreed text. *(6 ideas, 6 committed)*
- [[Catching Clashes]] — Nobody is told when someone else contradicts them, so the disagreement surfaces later as a mistake. *(4 ideas, 4 committed)*
- [[Knowing Why]] — A document says what to do but not why, so the same argument returns every few months. *(2 ideas, 2 committed)*
- [[People And Agents]] — People and their AI tools both write to team documents, and it is often unclear who did what on whose behalf. *(4 ideas, 4 committed)*
- [[Staying Current]] — Documents rot quietly: nobody is asked whether an old section is still true, and long-running drafts go stale against the official text. *(2 ideas, 2 committed)*
- [[Growing Past V1]] — What the spec names as later: ways to bring existing documents in, reach people outside the app, and fit larger organizations. *(8 ideas, 0 committed)*

## Epics

| Phase | Epic | Tasks | Points |
|---|---|---|---|
| 0 | [[Walking Skeleton]] | 7 | 18 |
| 0 | [[Clash Judgement Spike]] | 4 | 11 |
| 1 | [[Accounts And Document Access]] | 6 | 19 |
| 1 | [[SOP Editor With Drafts]] | 6 | 18 |
| 1 | [[Approval Rounds]] | 7 | 23 |
| 1 | [[Decision Record Beside The Document]] | 4 | 13 |
| 2 | [[Clash Check On Submit]] | 6 | 18 |
| 2 | [[Settling A Clash]] | 6 | 19 |
| 2 | [[Wording And Combined Versions]] | 4 | 11 |
| 3 | [[Agent Access]] | 5 | 12 |
| 3 | [[Kairan Tools For Agents]] | 5 | 14 |
| 4 | [[Gated Documents And Overrides]] | 4 | 10 |
| 4 | [[Reopening Approved Lines]] | 3 | 7 |
| 4 | [[Freshness And Draft Warnings]] | 4 | 11 |
| 5 | [[Own AI Key Per Workspace]] | 4 | 10 |
| 5 | [[Safe To Rely On]] | 6 | 17 |

## Committed

- [[Private Drafts And Explicit Submit]] → [[SOP Editor With Drafts]], Phase 1
- [[Batched Approval With Deadlines]] → [[Approval Rounds]], Phase 1
- [[Silence Counts As Yes]] → [[Approval Rounds]], Phase 1
- [[Majority Objection Sends It Back]] → [[Approval Rounds]], Phase 1
- [[Owner Gating And Overrides]] → [[Gated Documents And Overrides]], Phase 4
- [[Reopen With A Reason]] → [[Reopening Approved Lines]], Phase 4
- [[Contradiction Detection]] → [[Clash Judgement Spike]], Phase 0
- [[Relayed Negotiation]] → [[Settling A Clash]], Phase 2
- [[Clashes Stay Visible]] → [[Settling A Clash]], Phase 2
- [[Final Wording Pass]] → [[Wording And Combined Versions]], Phase 2
- [[Append-Only Event Log]] → [[Decision Record Beside The Document]], Phase 1
- [[Per-Line Decision Record]] → [[Decision Record Beside The Document]], Phase 1
- [[Accounts And Invite Links]] → [[Accounts And Document Access]], Phase 1
- [[Roles Per Document]] → [[Accounts And Document Access]], Phase 1
- [[MCP Server For Agents]] → [[Agent Access]], Phase 3
- [[Bring Your Own AI Key]] → [[Own AI Key Per Workspace]], Phase 5
- [[Freshness Checks]] → [[Freshness And Draft Warnings]], Phase 4
- [[Draft Collision Warnings]] → [[Freshness And Draft Warnings]], Phase 4

## Promising, unshaped

None. Everything in the spec's v1 list is committed.

## Parked & superseded

- [[Import And Sync]]
- [[Email Notifications]]
- [[Custom Approval Rules]]
- [[Real-Time Co-Editing]]
- [[Departments And Org-Wide Access]]
- [[Compliance Exports And Erasure]]
- [[More Document Types]]
- [[Paid Plans]]

## Decisions

- [[ADR-0001 Same Hosting As Payday]]
- [[ADR-0002 Claude As The V1 Mediator]]
- [[ADR-0003 Password Sign-In And Invite Links]]
- [[ADR-0004 One SOP Step Is One Section]]
- [[ADR-0005 One Event Log With Current-State Tables]]
- [[ADR-0006 Rules The Spec Leaves Open]]
- [[ADR-0007 Deadlines Close On Schedule And On Read]]
- [[ADR-0008 The Mediator Runs After Submit And Only Advises]]
- [[ADR-0009 Personal Access Tokens For Agents]]
- [[ADR-0010 Background Jobs Answer Only To Kairan]]
- [[ADR-0011 Tailwind CSS For Styling]]

## Sessions

- [[2026-12-15 Brainstorm - Kairan From The Spec]]

How this folder works: [[README]]
