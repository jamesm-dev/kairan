---
title: ROADMAP
created: 2026-12-15
updated: 2026-12-25
tags: [roadmap, project]
status: active
---

# ROADMAP

> [!abstract] Shape of the plan
> Seven phases. The riskiest assumption, that an AI can tell a real contradiction from a rewording, is
> tested in Phase 0 by a spike that needs no app. Phases 0 to 5 are v1 and the release; Phase 6, for large
> organizations, comes after it. The contract is [[SPECS]].

| Phase | Goal | Exit | Status |
|---|---|---|---|
| 0 | Walking skeleton | One real page live, checks on every push, and a scored answer on the mediator | in-progress |
| 1 | Agree on one SOP | Three people turn drafts into one official SOP, and every line can say why | verified |
| 2 | Settle clashes | Contradictions are caught, relayed and settled by the people involved | in-progress |
| 3 | Agents join in | An AI agent does everything its person can, recorded as that person, and tells them live what involves them | in-progress |
| 4 | Owners and upkeep | Gated documents, reopening with a reason, and 90-day checks | verified |
| 5 | Ready for a real team | Own AI keys, backups, cost limits, invite-only teams and Google or GitHub sign-in, and a month of real use | in-progress |
| 6 | Ready for a large organization | A company's security review approves Kairan: an audit log, two-step sign-in, single sign-on, teams that outlive one owner, and published terms | planned |

Phase status: `planned` → `in-progress` → `verified` (`/setup`: every criterion it can check is met) →
`done` (`/ship`: the release is live).

```mermaid
graph LR
  P0[Phase 0 - Skeleton] --> P1[Phase 1 - Agree]
  P0 -->|model chosen| P2[Phase 2 - Clashes]
  P1 --> P2
  P2 --> P3[Phase 3 - Agents]
  P2 --> P4[Phase 4 - Owners and upkeep]
  P3 --> P4
  P4 --> P5[Phase 5 - Real team]
  P5 -->|after the release| P6[Phase 6 - Large organization]
```

---

## Phase 0 — Walking skeleton

**Goal.** A page of Kairan is live on the internet through the whole stack, and it is known whether
Claude can be trusted to spot a contradiction.

**Epics.** [[Walking Skeleton]] · [[Clash Judgement Spike]]

**Exit criteria**
- [x] One command in `app/` starts the app with no outside service, and a page shows an SOP read from the database. — 2026-12-15, `pnpm dev` in a fresh clone and document.e2e.ts
- [x] Lint, typecheck, unit tests, a browser test and the build pass locally and in CI. — 2026-12-16, GitHub's app workflow green on develop (run 49602870272) and the pre-push checks; GitHub's workflows removed on 2026-12-17 (ADR-0025), so this rests on the pre-push checks alone; GitHub checks pull requests that change the app again from 2026-12-18 (ADR-0027); its runs start since the repository went public on 2026-12-24; each one from #73 to #79 failed on a fault only Linux shows, fixed in #79 and #80, and #80's run passed (run 51687932111)
- [x] A fresh copy goes from clone to running in under 15 minutes by following the README. — 2026-12-15, 28 s with an empty package store; not yet tried by another person
- [x] The events table refuses edits and deletes, proven by a test. — 2026-12-15, db.test.ts
- [ ] An ADR records the mediator model and its scores against the quality bar, or what changes because none met it.
- [x] The performance budget that can be measured locally is recorded in SPECS. — 2026-12-15, `pnpm perf`
- [ ] It is deployed and reachable — at release
- [ ] The scheduled function is seen to run by itself on the live site — at release
- [ ] The performance budget is measured on the live site from a phone — at release

**Demo.** "Here is an SOP on a public address, and here are the 60 disagreements we gave the AI and how
many it caught."

> [!warning] Risks
> - The spike needs the owner's Claude key. Early sign: no key by the time the labelled set is ready.
> - Kairan's own functions and SvelteKit's may not deploy together. Early sign: the local Netlify build
>   does not list them.

**Non-goals.** Accounts, editing, approval, any AI in the app itself.

---

## Phase 1 — Agree on one SOP

**Goal.** A small team turns private drafts into one official SOP by submitting, answering and letting
deadlines close, and any line can say why it says that.

**Epics.** [[Accounts And Document Access]] · [[Departments And Document Sharing]] ·
[[SOP Editor With Drafts]] · [[Downloads And Obsidian Vaults]] · [[Approval Rounds]] ·
[[Decision Record Beside The Document]] · [[Document Activity Panel]]

> [!note] Grown on 2026-12-15
> The owner added to this phase, the same day:
> - the Team page, roles built from permissions, and [[Departments And Document Sharing]]: 5 more
>   tasks in Accounts And Document Access and 10 in the new epic, 39 points. See
>   [[ADR-0013 Roles Are Sets Of Permissions]], which replaced
>   [[ADR-0012 Team Department And Document Access]].
> - Markdown documents with links, and [[Downloads And Obsidian Vaults]]: 4 more tasks in SOP Editor
>   With Drafts and 8 in the new epic, 35 points. See [[ADR-0014 Documents Are Markdown Files]].
> - Kairan's house style for every document, with a switch to plain Markdown, and the same choice
>   on HTML and PDF downloads: 1 more task in SOP Editor With Drafts and 1 in Downloads And Obsidian
>   Vaults, 4 points. See [[ADR-0015 One House Style For Documents]].
> - choosing who sees a new document while creating it (the team, several departments, people, and
>   invites to outsiders): 5 more tasks in Departments And Document Sharing, 11 points. See
>   [[ADR-0016 Choosing Who Sees A New Document]].
> - importing files, and new documents that save themselves as drafts (2026-12-16): 3 more tasks in
>   SOP Editor With Drafts, 10 points. See [[ADR-0017 Importing Files Into New Drafts]].
> - a panel beside each document with Pending, Conflicts and History shown old against new, owner
>   edits, same-step clashes, and an approval gate the team owner switches on (2026-12-16): 9 tasks
>   in the new epic [[Document Activity Panel]] and 2 more in Approval Rounds, 33 points. See
>   [[ADR-0018 Activity Panel Approval Gate And Owner Edits]].
> - the panel dragged wider, up to half the page, and its lists on a page of their own (2026-12-16):
>   1 more task in [[Document Activity Panel]], 2 points.
> - the title changed in the same place as the text (2026-12-16): 1 more task in
>   [[Document Activity Panel]], 2 points.
> - changing a password and deleting an account on the Account page (2026-12-17): 2 more tasks in
>   [[Accounts And Document Access]], 5 points; and, for team owners, the team's own Claude key, the
>   first task of [[Own AI Key Per Workspace]], built early but still counted in Phase 5. See
>   [[ADR-0021 Password Changes Account Deletion And The Team Key]].
> - a waiting change going back to its author when they leave the team (2026-12-18): 1 more task in
>   [[Approval Rounds]], 2 points. See [[ADR-0026 A Waiting Change Goes Back When Its Author Leaves]].
> - the panel as an overview with every change on the activity page, "Why?" beside the text, and how
>   changes go out set in a sheet (2026-12-23): 1 more task each in [[Document Activity Panel]],
>   [[Decision Record Beside The Document]] and [[Approval Rounds]], 6 points. See
>   [[ADR-0047 Activity Panel Is An Overview]].
>
> Phase 1 went from 73 points to 222. The clash checker in Phase 2, Kairan's biggest risk, starts
> later by that much.

**Exit criteria**
- [x] A browser test plays three people from sign-up to an official SOP, with one agreeing, one objecting and one silent. — 2026-12-19, three-people.e2e.ts (Ana agrees, Ben objects, Cara never answers; the deadline passes on a moved clock and it is official), 81356d6
- [x] A round closes at its deadline with nobody on the site, proven with a controlled clock. — 2026-12-17, server/rounds/rounds.test.ts (the scheduled tick on a controlled clock)
- [x] No person can read another's draft or a document they were not added to, proven across every route. — 2026-12-16, access.e2e.ts, routes.test.ts and editor.test.ts
- [x] A document in a department is open only to that department, the people it was shared with and the team owner, each with exactly the permissions their roles give, proven by a test per path. — 2026-12-16, access.test.ts (a table of cases) and access.e2e.ts
- [x] Any document downloads as Markdown, HTML, PDF and Word, and a team's zip opens in Obsidian with every link resolving, proven by a test. — 2026-12-19, download.test.ts and downloads.e2e.ts (four formats), vault.test.ts (each zip unpacked: every link resolves to one file, names unique, frontmatter parses) and vault.e2e.ts, 03632db
- [x] Selecting a line shows its author, answers, silent answers and reason. — 2026-12-19, line.test.ts and line-record.e2e.ts (a tap, the keyboard and no scripts), 03632db
- [x] The performance budget still holds with 100 steps, 20 members and 5,000 events. — 2026-12-19, pnpm perf on this computer with 100 steps, 20 members and 5,000 events: server p95 76.4 ms of 200, readable on a slow-4G phone in 1.24 s of 2.5, 79.6 KB of scripts of 80, 03632db

**Demo.** "Ana, Ben and Cara each submit. Cara never answers. The deadline passes, the SOP is official,
and clicking step 2 shows why."

> [!warning] Risks
> - The editor grows into a word processor. Early sign: anyone asks for a rich text library.
> - Time bugs around deadlines and time zones. Early sign: a test that passes only at some hours.

**Non-goals.** The mediator, agents, owners of single documents and their gating (Phase 4), email. The
team owner's gate and owner edits are in, since 2026-12-16.

---

## Phase 2 — Settle clashes

**Goal.** When two people contradict each other, Kairan notices, carries their reasons between them, and
keeps the clash visible until they settle it.

**Epics.** [[Clash Check On Submit]] · [[Settling A Clash]] · [[Wording And Combined Versions]]

**Exit criteria**
- [ ] The spec's own demo works with the real model: three onboarding SOPs, and day 1 against day 3 is caught and settled.
- [ ] The mediator's scores on the labelled set still meet the bar, run through the app's own code.
- [x] With the AI switched off, everything from Phase 1 still works and says what was not checked. — verified by ai-off.e2e.ts (with the checker off a change is sent, answered and made official, and each change says it was not checked), choose.test.ts and worker.test.ts (off: nothing taken, nothing held), 4f60b64, 4f49039 and b147d35, 2026-12-19
- [x] No test or code path lets the mediator change official text or answer for a person. — verified by boundary.test.ts (the checker's code imports no database, record, editor or rounds; a hostile checker leaves sections, changes and answers as they were), found.test.ts and findings.test.ts (its advice only ever opens a draft or a proposal, and every answer is a person's), 4f49039 and b02b47a, 2026-12-19
- [x] An unresolved clash shows both versions to every reader. — verified by found.test.ts (both versions to every reader), clashes.test.ts (same-step clashes) and clash-check.e2e.ts (an approver on neither side sees both, the lines marked in place), b02b47a and b147d35, 2026-12-19

> [!note] Built on 2026-12-19, merged into develop in #48
> Every exit criterion this computer can check is met, with the free practice checker. What remains
> are the two that need the real model: the spec's demo and the scores on the labelled set. Each is a
> paid run that waits for the owner's yes. Migration 0014 is on Supabase since 2026-12-21, with the owner's yes.

**Demo.** "Ben says laptops arrive on day 3, Ana says day 1. Kairan asks Ana, gives her Ben's reason, and
she agrees. Here is the record of it."

> [!warning] Risks
> - Good scores on the labelled set, poor ones on real SOPs. Early sign: "not a clash" pressed often.
> - Cost per check above the estimate. Early sign: the first week's token counts.

**Non-goals.** Other AI providers, agents, agreement by email.

---

## Phase 3 — Agents join in

**Goal.** A person's AI agent can do everything they can do in Kairan, and the record always shows whose
agent it was. Since 2026-12-17, also: everything on a document that involves other team members reaches
them live, through their agent when it is running and by email when nothing is
([[ADR-0024 Live Notices To People And Their Assistants]]).

**Epics.** [[Agent Access]] · [[Kairan Tools For Agents]] · [[Live Notices]] · [[Notices In The Assistant]] · [[Email When Nobody Is Listening]]

> [!note] Added on 2026-12-17
> The last three epics, 19 tasks and 52 points, were added at the owner's request. They roughly treble
> the phase, which had 10 tasks and 26 points. The owner chose to keep them in Phase 3 rather than move
> email to Phase 5 or add a phase. The Dashboard's list of notices (TSK-5A4017) joined the same day, also
> at the owner's request.

> [!note] Added on 2026-12-23
> At the owner's request, the Dashboard opens with the team's last two weeks on the reader's documents as
> a chart, and its notices are one row a document: 2 more tasks in [[Live Notices]], 5 points.

**Exit criteria**
- [ ] Claude Code connects with a token, reads an SOP, drafts, submits, and answers when its person says so.
- [x] One scenario run through the web and through the tools leaves the same events, apart from "via agent". — verified by parity.test.ts, 916ab15, 2026-12-19
- [x] A withdrawn token stops working on the next request. — verified by handler.test.ts (the key looked up in the database on every request) and agent-tokens.e2e.ts (a withdrawn key refused on its next call), a97b20a, 2026-12-19
- [x] A decision is recorded on how the Claude app connects. — verified by ADR-0033 (proposed until one check with the Claude app on the published site), 89d3690, 2026-12-19
- [ ] Ben's assistant submits a change, and Ana's open Claude Code session tells her within seconds that it needs her answer.
- [ ] Someone with no assistant or page open gets an email about a change that needs them within 30 minutes.

> [!note] Built on 2026-12-19, merged into develop in #50
> Everything this computer can check is met, with stand-ins for the outside services: a scripted
> assistant over a real server, an in-process live signal, and an outbox page for email. What remains
> needs the owner: one run inside Claude Code itself (the first exit criterion and TSK-BAE3A1, and with
> it Ana told within seconds), the Supabase spike for published live signals (TSK-B9F038), and an email
> service with a sending address (TSK-2B288C), which the last criterion needs. Migrations 0015 and 0016
> are on Supabase since 2026-12-21, with the owner's yes.

**Demo.** "I tell Claude 'submit this update'. It appears in Kairan as mine, marked via agent. Seconds
later, Ana's Claude tells her it needs her answer, and it is at the top of her Dashboard."

> [!warning] Risks
> - The Claude app may need OAuth. Early sign: the one-day spike at the start of the phase.
> - A private live channel per person may not be securable without Supabase's own sign-in. Early sign:
>   the one-day spike at the start of [[Live Notices]].
> - Claude Code channels are a research preview.

**Non-goals.** Tools for features that arrive in Phase 4; a public directory listing; typing into one
text together ([[Real-Time Co-Editing]]); comments ([[Comments On A Change]], a later epic).

---

## Phase 4 — Owners and upkeep

**Goal.** Important documents have an owner with the last word, approved lines can be questioned
properly, and old sections do not rot unnoticed.

**Epics.** [[Gated Documents And Overrides]] · [[Reopening Approved Lines]] ·
[[Freshness And Draft Warnings]]

**Exit criteria**
- [x] On a gated document nothing becomes official without the owner, proven across the web and the tools. — verified by rounds/owner.test.ts (every path waits for the owner), owner-signoff.e2e.ts and parity-owner.test.ts (one signed-off scenario through the pages and through the tools leaves the same events, apart from "via agent"), f255c7a, 27c354c and 99270b1, 2026-12-20
- [x] Every override has a reason, and everyone involved can see it. — verified by override.test.ts (refused without a reason; every reader sees it in History), upkeep.test.ts (the author, those asked and the owner are told) and owner-signoff.e2e.ts, e726722 and 99270b1, 2026-12-20
- [x] Reopening a line shows its record before it accepts a reason. — verified by reopen.test.ts, reopen.e2e.ts, tools.test.ts (`request_reopen`) and owners-demo.e2e.ts, 0e6282b, 27c354c and 770b03c, 2026-12-20
- [x] A section past its freshness window asks one person, and their answer is in the record. — verified by freshness/index.test.ts, freshness.e2e.ts, upkeep-record.test.ts and owners-demo.e2e.ts, 9dc6aaf, a887a9b and 770b03c, 2026-12-20
- [x] A draft on changed text cannot overwrite the newer version without saying so. — verified by since.test.ts and draft-since.e2e.ts, 2633fbb, 2026-12-20

> [!note] Built on 2026-12-20, merged into develop in #52
> Every exit criterion is met on this computer, and the demo runs as owners-demo.e2e.ts with the demo
> people. Overriding and the owner's settings stay on the web, as ADR-0037 rule 12 says. Migrations 0017
> and 0018 are on Supabase since 2026-12-21, with the owner's yes. Nothing is deployed.

**Demo.** "This line was approved in December. Fay asks to reopen it, sees why it says that, and gives
her reason."

> [!warning] Risks
> - Overrides feel like rank beating agreement. Early sign: trial teams avoid turning gating on.

**Non-goals.** Custom approval rules. Departments moved to Phase 1 by
[[ADR-0012 Team Department And Document Access]], now [[ADR-0013 Roles Are Sets Of Permissions]].

---

## Phase 5 — Ready for a real team

**Goal.** A team outside the project runs a real SOP on Kairan for a month and trusts it.

**Epics.** [[Own AI Key Per Workspace]] · [[Safe To Rely On]] · [[Access Requests And Solo Accounts]] · [[Public Links For Solo Documents]] · [[Sign-In With Google And GitHub]]

**Exit criteria**
- [x] A full copy downloads, and restoring it into an empty database gives the same documents and record. — verified by backup.test.ts (the team owner's signed zip holds exactly the team's rows and no secret; restored into an empty database, every row is back and the pages read the same), columns.test.ts and backup.e2e.ts, ac82722, 56f2408 and 62d3d42, 2026-12-20
- [x] The security review has no open serious finding. — verified by [[ADR-0042 The Phase 5 Security Review]] (the whole app audited at 711e2bc; the one serious finding and both moderate ones fixed, each with a test that failed before: worker.cost.test.ts, audit-accounts.test.ts, limit.test.ts), 7402ba2, cda4fed and 443ae7d, 2026-12-20; reviewed again before release, at 3fe5fe0, in [[ADR-0049 The Pre-Release Security Review]]: no serious finding, the moderate and low ones fixed, each with its test, 98493df, 2026-12-24
- [ ] An organization runs the mediator on its own key, on a model that met the bar.
- [x] A monthly cost cap pauses checks and says so. — verified by costs.test.ts (the team cap and Kairan's ceilings hold new checks, passed by at most one batch, and the waiting ones run when the month turns or a limit is raised) and costs.e2e.ts (a low limit holds the check and its page says why; raising it lets the check run), 6a52a63, 2026-12-20
- [x] Only someone invited or approved is in a team; anyone else's account reaches only its own documents and their links, and Google and GitHub sign in under the same rules. — verified by access-requests.e2e.ts (asked, approved, and the link starts the team, once), solo.e2e.ts (a plain sign-up has no team, no Team page and no checks, and keeps its documents apart after joining one), public-link.e2e.ts, sign-in-providers.e2e.ts (a first Google sign-in is a solo account; an existing address is never joined by itself) and access.e2e.ts (every route, by these rules), with solo-routes.test.ts, editor/solo.test.ts, links.test.ts, sign-in.test.ts and mcp/tools.test.ts, 3af5b58, 0f2ba2d and c10b288, 2026-12-21
- [ ] One team runs a real SOP for 30 days, and at least half its members open the decision record — at release

> [!note] Built on 2026-12-20, merged into develop in #54
> Every exit criterion this computer can check is met, with the demo people, and the security review has no
> open serious finding. What remains needs the owner: a paid scoring run on the held-back set, so a model can be
> offered for a team's own key (TSK-1AA277), and the month with a real team, at release. Migrations 0019 and
> 0020 are on Supabase since 2026-12-21, with the owner's yes. Nothing is deployed.

> [!note] Three epics added on 2026-12-21, before the release
> At the owner's request: a team only by invite or an approved request, with a public request form and a
> site admin who approves; everyone else a solo account whose documents are its own, shared only by a
> public read-only link; and the "coming soon" Google and GitHub sign-in made real. They add one exit
> criterion and about two days before the release. See [[ADR-0044 Invite-Only Teams And Solo Accounts]] and
> [[ADR-0045 Sign-In With Google And GitHub]]. The same day the owner chose Resend for email and OpenAI as
> the second AI company ([[ADR-0043 Resend Email And OpenAI As Second AI Company]]).

> [!note] The three epics built on 2026-12-21, merged into develop in #57
> Every task of the three epics is done on this computer, with a stand-in for Google and GitHub, and the new exit
> criterion is met. Resend sends email once the owner makes its account and a domain, and a team's OpenAI key runs
> once an OpenAI model has a passing score. The document page stays under its script budget by trimming what the
> new pages added to it ([[ADR-0046 Routes Stay In The Browser]]). Migrations 0021 and 0022 are on Supabase
> since 2026-12-21, with the owner's yes. Nothing is deployed.

**Demo.** "This team's onboarding SOP has lived here for a month. Their new hire asked why laptops come on
day 3, and found out."

> [!warning] Risks
> - No trial team is ready. Early sign: the interviews have not started by the end of Phase 1.
> - The free plans pause or run out mid-trial. Early sign: the credit use measured in Phase 0.

**Non-goals.** Billing, imports, email.

---

## Phase 6 — Ready for a large organization

**Goal.** A company's security review approves Kairan for a large team: it can show who did what and who got
in, control how people sign in and when they stop, run a team that outlives one person, and find the terms
and policies it needs.

**Epics.** [[Audit Log And Security Events]] · [[Two-Step Sign-In Required By Teams]] · [[Single Sign-On And Provisioning]] · [[Team Ownership And Policies]] · [[Disclosure Terms And Operations]]

**Exit criteria**
- [ ] A team owner exports a year of the team's record and security events, and every sign-in and access change is in it.
- [ ] A team that requires two-step sign-in has no member who reaches its documents without it.
- [ ] A company signs its people in through its own identity provider, and a person it removes loses access at once.
- [ ] A team outlives its owner: ownership moves to another member, and the team can be closed with a final copy.
- [ ] A vulnerability can be reported by a published route, and a monthly restore test has passed.
- [ ] One company's security review approves Kairan — at release

> [!note] Planned on 2026-12-24, after the release
> The owner asked for the app to be checked with governance and security compliance for large teams first.
> What had to be fixed before the release is fixed in Phase 5 ([[ADR-0049 The Pre-Release Security Review]]);
> what large teams need beyond fixes is this phase, which the owner chose to plan after the release. The
> owner's four groups of work became five epics: two-step sign-in and single sign-on are two outcomes, so
> they are two epics. Points are first estimates, and the two spikes settle the approach before the larger
> tasks are sized again. See [[2026-12-24 Brainstorm - Enterprise Readiness]].

**Demo.** "Their IT team removed a leaver in their identity provider at 9:02. At 9:02 the leaver's sessions
and assistant keys stopped, and the team's audit export shows both."

> [!warning] Risks
> - Single sign-on needs an identity provider's account to try against. Early sign: the spike finds no free
>   developer account for the provider it picks.
> - Removing anything (old security events, a closed team) needs a login other than the app's own
>   ([[ADR-0050 The App Runs As A Role That Owns Nothing]]). Early sign: a removal job is written to run
>   inside the app.
> - The terms wait on the owner and maybe a lawyer. Early sign: a company asks for a data processing
>   agreement before one exists.

**Non-goals.** A SOC 2 or ISO 27001 audit itself, billing, data kept in more than one region, imports.
