---
title: INDEX
created: 2026-12-15
updated: 2026-12-24
tags: [moc]
status: active
---

# Idea Vault

> [!abstract] State
> **Spec:** [[SPECS]] (active) · **Roadmap:** [[ROADMAP]] (active) · 55 ideas across 9 themes ·
> 30 epics in 7 phases · 202 tasks, 164 done. Phase 1 is verified in `app/`; Phase 0 waits for the model scores; Phases 2 and 3 are built and
> merged into develop (#48, #50), with what remains waiting for the owner; Phase 4 is built and merged into develop
> (#52); Phase 5 is built and merged into develop (#54), and on 2026-12-21 the owner added three epics to it before the
> release (invite-only teams, solo accounts with public links, Google and GitHub sign-in), built the same day and merged into develop (#57),
> with the rest waiting for the owner and the release. On 2026-12-24 a security review before the release fixed what it
> found, and Phase 6, for large organizations, was planned after the release.

## Themes

- [[Agreeing On Changes]] — Teams keep several versions of one document because there is no light way to turn many edits into one agreed text. *(8 ideas, 7 committed)*
- [[Catching Clashes]] — Nobody is told when someone else contradicts them, so the disagreement surfaces later as a mistake. *(9 ideas, 4 committed)*
- [[Trusting The Mediator]] — A clash checker that is wrong too often gets ignored, and one tested only on its builder's cases cannot be trusted with a new model. *(4 ideas, 0 committed)*
- [[Paying For Checks]] — Every check costs money on someone's key; the bill has to stay too small to think about, without dropping below the bar. *(4 ideas, 0 committed)*
- [[Knowing Why]] — A document says what to do but not why, so the same argument returns every few months. *(3 ideas, 2 committed)*
- [[People And Agents]] — People and their AI tools both write to team documents, and it is often unclear who did what on whose behalf. *(11 ideas, 11 committed)*
- [[Staying Current]] — Documents rot quietly: nobody is asked whether an old section is still true, and long-running drafts go stale against the official text. *(2 ideas, 2 committed)*
- [[Owning The Files]] — A team's documents end up locked inside whichever tool wrote them; Kairan keeps them as plain Markdown the team can take anywhere and open in Obsidian. *(3 ideas, 3 committed)*
- [[Growing Past V1]] — What the spec names as later: ways to bring existing documents in, reach people outside the app, and fit larger organizations. *(11 ideas, 6 committed)*

## Epics

| Phase | Epic | Tasks | Points |
|---|---|---|---|
| 0 | [[Walking Skeleton]] | 7 | 18 |
| 0 | [[Clash Judgement Spike]] | 4 | 11 |
| 1 | [[Accounts And Document Access]] | 13 | 38 |
| 1 | [[Departments And Document Sharing]] | 15 | 36 |
| 1 | [[SOP Editor With Drafts]] | 14 | 43 |
| 1 | [[Downloads And Obsidian Vaults]] | 9 | 24 |
| 1 | [[Approval Rounds]] | 11 | 31 |
| 1 | [[Decision Record Beside The Document]] | 5 | 15 |
| 1 | [[Document Activity Panel]] | 12 | 35 |
| 2 | [[Clash Check On Submit]] | 6 | 18 |
| 2 | [[Settling A Clash]] | 6 | 19 |
| 2 | [[Wording And Combined Versions]] | 4 | 11 |
| 3 | [[Agent Access]] | 5 | 12 |
| 3 | [[Kairan Tools For Agents]] | 5 | 14 |
| 3 | [[Live Notices]] | 11 | 33 |
| 3 | [[Notices In The Assistant]] | 5 | 13 |
| 3 | [[Email When Nobody Is Listening]] | 6 | 14 |
| 4 | [[Gated Documents And Overrides]] | 4 | 10 |
| 4 | [[Reopening Approved Lines]] | 3 | 7 |
| 4 | [[Freshness And Draft Warnings]] | 4 | 11 |
| 5 | [[Own AI Key Per Workspace]] | 5 | 15 |
| 5 | [[Safe To Rely On]] | 6 | 17 |
| 5 | [[Access Requests And Solo Accounts]] | 7 | 26 |
| 5 | [[Public Links For Solo Documents]] | 3 | 8 |
| 5 | [[Sign-In With Google And GitHub]] | 4 | 13 |
| 6 | [[Audit Log And Security Events]] | 6 | 20 |
| 6 | [[Two-Step Sign-In Required By Teams]] | 6 | 15 |
| 6 | [[Single Sign-On And Provisioning]] | 5 | 17 |
| 6 | [[Team Ownership And Policies]] | 5 | 15 |
| 6 | [[Disclosure Terms And Operations]] | 6 | 13 |

## Committed

- [[Private Drafts And Explicit Submit]] → [[SOP Editor With Drafts]], Phase 1
- [[Markdown As The Backbone]] → [[SOP Editor With Drafts]], Phase 1
- [[Linked Documents]] → [[SOP Editor With Drafts]], [[Downloads And Obsidian Vaults]], Phase 1
- [[Downloads In Any Format]] → [[Downloads And Obsidian Vaults]], Phase 1
- [[Batched Approval With Deadlines]] → [[Approval Rounds]], Phase 1
- [[Silence Counts As Yes]] → [[Approval Rounds]], Phase 1
- [[Majority Objection Sends It Back]] → [[Approval Rounds]], Phase 1
- [[Activity Panel Beside The Document]] → [[Document Activity Panel]], Phase 1
- [[Owner Gating And Overrides]] → [[Gated Documents And Overrides]], Phase 4
- [[Reopen With A Reason]] → [[Reopening Approved Lines]], Phase 4
- [[Contradiction Detection]] → [[Clash Judgement Spike]], Phase 0
- [[Relayed Negotiation]] → [[Settling A Clash]], Phase 2
- [[Clashes Stay Visible]] → [[Settling A Clash]], Phase 2
- [[Final Wording Pass]] → [[Wording And Combined Versions]], Phase 2
- [[Free Number And Day Check]] → [[Clash Check On Submit]], Phase 2
- [[Append-Only Event Log]] → [[Decision Record Beside The Document]], Phase 1
- [[Per-Line Decision Record]] → [[Decision Record Beside The Document]], Phase 1
- [[Accounts And Invite Links]] → [[Accounts And Document Access]], Phase 1
- [[Roles Per Document]] → [[Accounts And Document Access]], Phase 1
- [[Departments And Org-Wide Access]] → [[Departments And Document Sharing]], Phase 1
- [[MCP Server For Agents]] → [[Agent Access]], Phase 3
- [[Bring Your Own AI Key]] → [[Own AI Key Per Workspace]], Phase 5
- [[Live Notices Through Agents]] → [[Live Notices]], [[Notices In The Assistant]], Phase 3
- [[Email Notifications]] → [[Email When Nobody Is Listening]], Phase 3
- [[Freshness Checks]] → [[Freshness And Draft Warnings]], Phase 4
- [[Draft Collision Warnings]] → [[Freshness And Draft Warnings]], Phase 4
- [[Invite-Only Teams And Access Requests]] → [[Access Requests And Solo Accounts]], Phase 5
- [[Solo Accounts]] → [[Access Requests And Solo Accounts]], Phase 5
- [[Public Read-Only Links]] → [[Public Links For Solo Documents]], Phase 5
- [[Google And GitHub Sign-In]] → [[Sign-In With Google And GitHub]], Phase 5
- [[Security Event Log]] → [[Audit Log And Security Events]], Phase 6
- [[Compliance Exports And Erasure]] → [[Audit Log And Security Events]], Phase 6
- [[Two-Step Sign-In]] → [[Two-Step Sign-In Required By Teams]], Phase 6
- [[Company Single Sign-On]] → [[Single Sign-On And Provisioning]], Phase 6
- [[Team Lifecycle]] → [[Team Ownership And Policies]], Phase 6
- [[Security Policy And Operations]] → [[Disclosure Terms And Operations]], Phase 6

## Promising, unshaped

From [[2026-12-17 Brainstorm - The Mediator Agent]]; the rest of that session's ideas are under their
themes, at `seed` or `exploring`.

- [[Ask Before Labelling]] — [[Trusting The Mediator]], now, 4 / 2 / 4
- [[One Check Per Round]] — [[Paying For Checks]], now, 4 / 2 / 3
- [[First-Day Library Scan]] — [[Catching Clashes]], next, 5 / 3 / 3

## Parked & superseded

- [[Import And Sync]]
- [[Custom Approval Rules]]
- [[Real-Time Co-Editing]]
- [[More Document Types]]
- [[Paid Plans]]

## Decisions

- [[ADR-0001 Same Hosting As Payday]]
- [[ADR-0002 Claude As The V1 Mediator]]
- [[ADR-0003 Password Sign-In And Invite Links]] (superseded)
- [[ADR-0004 One SOP Step Is One Section]] (superseded)
- [[ADR-0005 One Event Log With Current-State Tables]]
- [[ADR-0006 Rules The Spec Leaves Open]]
- [[ADR-0007 Deadlines Close On Schedule And On Read]]
- [[ADR-0008 The Mediator Runs After Submit And Only Advises]]
- [[ADR-0009 Personal Access Tokens For Agents]]
- [[ADR-0010 Background Jobs Answer Only To Kairan]]
- [[ADR-0011 Tailwind CSS For Styling]]
- [[ADR-0012 Team Department And Document Access]] (superseded)
- [[ADR-0013 Roles Are Sets Of Permissions]]
- [[ADR-0014 Documents Are Markdown Files]]
- [[ADR-0015 One House Style For Documents]]
- [[ADR-0016 Choosing Who Sees A New Document]]
- [[ADR-0017 Importing Files Into New Drafts]]
- [[ADR-0018 Activity Panel Approval Gate And Owner Edits]]
- [[ADR-0019 How Rounds Go Out And Close]]
- [[ADR-0020 Settling Same-Step Clashes]]
- [[ADR-0021 Password Changes Account Deletion And The Team Key]]
- [[ADR-0022 A Team AI Key From Six Companies]]
- [[ADR-0023 Where The Mediator Runs And How It Is Reached]]
- [[ADR-0024 Live Notices To People And Their Assistants]]
- [[ADR-0025 Checks Run Before Each Push Not On GitHub]]
- [[ADR-0026 A Waiting Change Goes Back When Its Author Leaves]]
- [[ADR-0027 App Checks On GitHub For Code Pull Requests]]
- [[ADR-0028 The Record Says Where Each Step Goes]]
- [[ADR-0029 Archiving A Document]]
- [[ADR-0030 The Reader's Time Zone Comes From Their Browser]]
- [[ADR-0031 How The Clash Checker Is Picked]]
- [[ADR-0032 Settling Clashes The Checker Finds]]
- [[ADR-0033 The Claude App Connects With A Personal Token]]
- [[ADR-0034 Assistants Work Through Personal Keys]]
- [[ADR-0035 Live Notices And Email On A Laptop]]
- [[ADR-0036 Published Live Signals Through Supabase Realtime]]
- [[ADR-0037 Document Owners Sign-Off And Overrides]]
- [[ADR-0038 Reopening Freshness And Draft Warnings]]
- [[ADR-0039 A Full Copy Of A Team And Its Restore]]
- [[ADR-0040 Check Costs The Monthly Cap And The Team Key]]
- [[ADR-0041 Access Reset Links]]
- [[ADR-0042 The Phase 5 Security Review]]
- [[ADR-0043 Resend Email And OpenAI As Second AI Company]]
- [[ADR-0044 Invite-Only Teams And Solo Accounts]]
- [[ADR-0045 Sign-In With Google And GitHub]]
- [[ADR-0046 Routes Stay In The Browser]]
- [[ADR-0047 Activity Panel Is An Overview]]
- [[ADR-0048 Functional Source License]]
- [[ADR-0049 The Pre-Release Security Review]]
- [[ADR-0050 The App Runs As A Role That Owns Nothing]]

## Sessions

- [[2026-12-15 Brainstorm - Kairan From The Spec]]
- [[2026-12-15 Brainstorm - Documents As Markdown Files]]
- [[2026-12-16 Brainstorm - Document Activity Panel]]
- [[2026-12-17 Brainstorm - The Mediator Agent]]
- [[2026-12-17 Brainstorm - Live Notices]]
- [[2026-12-21 Brainstorm - Invite-Only Access]]
- [[2026-12-24 Brainstorm - Enterprise Readiness]]

How this folder works: [[README]]
